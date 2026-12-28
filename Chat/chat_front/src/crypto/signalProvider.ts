import {
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress
} from '@privacyresearch/libsignal-protocol-typescript';
import type { ChatLocalDatabase } from '@/db/index';
import type { CryptoProvider, EncryptedEnvelope } from '@/crypto/types';
import {
  DexieSignalStore,
  type IdentityChangedCallback
} from '@/crypto/dexieSignalStore';
import {
  arrayBufferToBase64,
  arrayBufferToUtf8,
  base64ToArrayBuffer,
  base64ToBinaryString,
  binaryStringToBase64,
  utf8ToArrayBuffer
} from '@/crypto/encoding';
import { computeSafetyNumber } from '@/crypto/safetyNumber';
import { parseDecryptedPlaintext } from '@/crypto/plaintextParser';
import {
  fetchPeerKeyBundle,
  fetchPreKeyCount,
  uploadKeyBundle
} from '@/api/keys';
import type {
  OneTimePreKeyDTO,
  PreKeyBundleResponse,
  PreKeyCountResponse,
  SafetyNumberInfo,
  UploadKeyBundlePayload
} from '@/types/crypto';
import type { MessagePlaintext } from '@/types/message';
import { logger } from '@/utils/logger';

const INITIAL_PREKEY_BATCH_SIZE = 50;
const LOW_PREKEY_THRESHOLD = 10;
const DEVICE_ID = 1;
const CURRENT_BUNDLE_SYNC_VERSION = 'v1.5.4';

function isBundleNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const maybeAxios = err as { response?: { status?: number }; message?: string };
  if (maybeAxios.response?.status === 404) {
    return true;
  }
  const msg = typeof maybeAxios.message === 'string' ? maybeAxios.message : '';
  return /not\s*found|尚未上传|404/i.test(msg);
}

function isRecoverableSessionError(err: unknown): boolean {
  if (err instanceof SyntaxError) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /no\s+session|bad\s+mac|message\s+key|untrusted\s+identity|identity\s+key|session\s+error|invalid\s+key|corrupt|prekey|deserialize|json/i.test(
    msg
  );
}

export interface KeyServerTransport {
  uploadKeyBundle(payload: UploadKeyBundlePayload): Promise<PreKeyCountResponse>;
  fetchPeerKeyBundle(userId: number, options?: { readonly?: boolean }): Promise<PreKeyBundleResponse>;
  fetchPreKeyCount(): Promise<PreKeyCountResponse>;
}

const defaultKeyTransport: KeyServerTransport = {
  uploadKeyBundle,
  fetchPeerKeyBundle,
  fetchPreKeyCount
};

/**
 * Production E2EE CryptoProvider powered by Signal Protocol (X3DH + Double Ratchet).
 * Private keys stay exclusively inside local IndexedDB (`identity` & `signal_sessions`).
 */
export class SignalCryptoProvider implements CryptoProvider {
  readonly name = 'signal-v3';
  private readonly userId: number;
  private readonly store: DexieSignalStore;
  private readonly transport: KeyServerTransport;
  private initPromise: Promise<void> | null = null;
  private sessionQueues = new Map<number, Promise<unknown>>();

  constructor(params: {
    userId: number;
    db: ChatLocalDatabase;
    transport?: KeyServerTransport;
    onIdentityChanged?: IdentityChangedCallback;
  }) {
    this.userId = params.userId;
    this.store = new DexieSignalStore(params.db, params.onIdentityChanged);
    this.transport = params.transport ?? defaultKeyTransport;
  }

  getSignalStore(): DexieSignalStore {
    return this.store;
  }

  /**
   * Initializes local Signal keys on first login (50 OTPKs) or silently replenishes when remaining < 10.
   */
  async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.doInitialize().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  resetInitCache(): void {
    this.initPromise = null;
  }

  async hasLocalIdentity(): Promise<boolean> {
    const [existingIdentity, existingRegId] = await Promise.all([
      this.store.getIdentityKeyPair(),
      this.store.getLocalRegistrationId()
    ]);
    return Boolean(existingIdentity && existingRegId);
  }

  /**
   * Read-only check used during new-device login before generating keys:
   * returns the existing server bundle if the account already registered E2EE keys on another device,
   * or null if no server bundle exists yet (HTTP 404) or if the probe cannot reach the server.
   */
  async probeExistingServerBundle(): Promise<PreKeyBundleResponse | null> {
    try {
      return await this.transport.fetchPeerKeyBundle(this.userId, { readonly: true });
    } catch (err) {
      if (!isBundleNotFoundError(err)) {
        logger.warn(
          'crypto',
          'probe_server_bundle',
          '探测服务端既有设备公钥包失败，跳过冲突拦截',
          { user_id: this.userId },
          err
        );
      }
      return null;
    }
  }

  /**
   * Explicitly generates a brand-new device key bundle and overwrites the previous device's bundle on server
   * after the user confirms new-device reset in DeviceKeyConflictDialog.
   */
  async forceOverwriteFreshBundle(): Promise<void> {
    this.initPromise = null;
    const p = this.generateAndUploadFreshBundle();
    this.initPromise = p.catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  private async doInitialize(): Promise<void> {
    const existingIdentity = await this.store.getIdentityKeyPair();
    const existingRegId = await this.store.getLocalRegistrationId();

    if (!existingIdentity || !existingRegId) {
      await this.generateAndUploadFreshBundle();
      return;
    }

    // Self-healing health check: verify server still holds our matching device_keys bundle (readonly)
    const localIdentityPubB64 = arrayBufferToBase64(existingIdentity.pubKey);
    const localSpkMeta = await this.store.getSignedPreKeyMeta();
    let healedFullBundle = false;
    try {
      const serverSelf = await this.transport.fetchPeerKeyBundle(this.userId, { readonly: true });
      const mismatch =
        serverSelf.identity_pub_key !== localIdentityPubB64 ||
        serverSelf.registration_id !== existingRegId ||
        (localSpkMeta !== undefined && serverSelf.signed_prekey_id !== localSpkMeta.keyId);
      if (mismatch) {
        logger.warn('crypto', 'self_heal_bundle', '检测到服务端设备公钥包与本机不一致，自动重传完整公钥包', {
          user_id: this.userId
        });
        await this.syncCurrentPublicBundleToServer();
        healedFullBundle = true;
      }
    } catch (err) {
      if (isBundleNotFoundError(err)) {
        logger.warn('crypto', 'self_heal_bundle', '服务端缺失本机设备公钥包，自动重新上传完整公钥包', {
          user_id: this.userId
        });
        await this.syncCurrentPublicBundleToServer();
        healedFullBundle = true;
      } else {
        logger.warn('crypto', 'check_self_bundle', '自检服务端设备公钥包失败，稍后重试', { user_id: this.userId }, err);
      }
    }

    if (!healedFullBundle) {
      const syncVer = await this.store.getBundleSyncVersion();
      if (syncVer !== CURRENT_BUNDLE_SYNC_VERSION) {
        try {
          await this.syncCurrentPublicBundleToServer();
          healedFullBundle = true;
        } catch (err) {
          logger.warn(
            'crypto',
            'v154_resync_bundle',
            '一次性公钥包自愈同步失败，下次启动自动重试',
            { user_id: this.userId },
            err
          );
        }
      }
    }

    if (healedFullBundle) {
      return;
    }

    // Existing identity verified on server: check remaining One-Time PreKeys on server
    try {
      const { remaining_count } = await this.transport.fetchPreKeyCount();
      if (remaining_count < LOW_PREKEY_THRESHOLD) {
        await this.replenishOneTimePreKeys(INITIAL_PREKEY_BATCH_SIZE);
      }
    } catch (err) {
      logger.warn('crypto', 'check_prekeys', '查询一次性预密钥余量失败，稍后重试', { user_id: this.userId }, err);
    }
  }

  private async generateAndUploadFreshBundle(): Promise<void> {
    const registrationId = KeyHelper.generateRegistrationId();
    const identityKeyPair = await KeyHelper.generateIdentityKeyPair();
    const signedPreKeyId = 1;
    const signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, signedPreKeyId);

    await this.store.putLocalRegistrationId(registrationId);
    await this.store.putIdentityKeyPair(identityKeyPair);
    await this.store.storeSignedPreKey(signedPreKeyId, signedPreKey.keyPair);
    await this.store.putSignedPreKeyMeta({
      keyId: signedPreKeyId,
      pubKey: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
      signature: arrayBufferToBase64(signedPreKey.signature)
    });

    const preKeysDTO = await this.generateAndStorePreKeyBatch(1, INITIAL_PREKEY_BATCH_SIZE);
    await this.store.setNextPreKeyId(1 + INITIAL_PREKEY_BATCH_SIZE);

    await this.transport.uploadKeyBundle({
      registration_id: registrationId,
      identity_pub_key: arrayBufferToBase64(identityKeyPair.pubKey),
      signed_prekey_id: signedPreKeyId,
      signed_prekey_pub: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
      signed_prekey_sig: arrayBufferToBase64(signedPreKey.signature),
      one_time_prekeys: preKeysDTO
    });
    await this.store.setBundleSyncVersion(CURRENT_BUNDLE_SYNC_VERSION);

    logger.info('crypto', 'init_keys', '本地设备密钥初始化完成并已上传公钥包', {
      user_id: this.userId,
      prekey_count: preKeysDTO.length
    });
  }

  async syncCurrentPublicBundleToServer(): Promise<void> {
    const identity = await this.store.getIdentityKeyPair();
    const regId = await this.store.getLocalRegistrationId();
    if (!identity || !regId) return;

    let spkMeta = await this.store.getSignedPreKeyMeta();
    if (!spkMeta) {
      const signedPreKeyId = 1;
      const signedPreKey = await KeyHelper.generateSignedPreKey(identity, signedPreKeyId);
      await this.store.storeSignedPreKey(signedPreKeyId, signedPreKey.keyPair);
      spkMeta = {
        keyId: signedPreKeyId,
        pubKey: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
        signature: arrayBufferToBase64(signedPreKey.signature)
      };
      await this.store.putSignedPreKeyMeta(spkMeta);
    }

    const startId = await this.store.getNextPreKeyId();
    const preKeysDTO = await this.generateAndStorePreKeyBatch(startId, INITIAL_PREKEY_BATCH_SIZE);
    await this.store.setNextPreKeyId(startId + INITIAL_PREKEY_BATCH_SIZE);

    await this.transport.uploadKeyBundle({
      registration_id: regId,
      identity_pub_key: arrayBufferToBase64(identity.pubKey),
      signed_prekey_id: spkMeta.keyId,
      signed_prekey_pub: spkMeta.pubKey,
      signed_prekey_sig: spkMeta.signature,
      one_time_prekeys: preKeysDTO
    });
    await this.store.setBundleSyncVersion(CURRENT_BUNDLE_SYNC_VERSION);

    logger.info('crypto', 'sync_bundle', '已将本机完整公钥包重新同步至服务端', {
      user_id: this.userId,
      prekey_count: preKeysDTO.length
    });
  }

  /**
   * Resets only the local Signal ratchet sessions with a peer (preserving cached peerIdentity
   * and all local chat history) so the next outgoing message initiates a clean X3DH handshake.
   */
  async resetPeerSession(peerId: number): Promise<void> {
    return this.enqueuePeerOp(peerId, async () => {
      await this.store.removeAllSessionsForPeer(peerId);
      logger.info('crypto', 'reset_peer_session', '已重置与对端的加密会话状态', {
        user_id: this.userId,
        peer_id: peerId
      });
    });
  }

  /**
   * Clears local Signal ratchet session and cached peer identity key for a contact
   * (e.g. when removing a contact so re-adding establishes a completely clean X3DH session).
   */
  async clearPeerSession(peerId: number): Promise<void> {
    return this.enqueuePeerOp(peerId, async () => {
      const address = new SignalProtocolAddress(String(peerId), DEVICE_ID);
      await this.store.removeSession(address.toString());
      await this.store.removePeerIdentityKey(peerId);
      logger.info('crypto', 'clear_peer_session', '已清理联系人本地 Signal 会话与远端身份缓存', {
        user_id: this.userId,
        peer_id: peerId
      });
    });
  }

  async replenishOneTimePreKeys(batchSize = INITIAL_PREKEY_BATCH_SIZE): Promise<number> {
    const startId = await this.store.getNextPreKeyId();
    const preKeysDTO = await this.generateAndStorePreKeyBatch(startId, batchSize);
    await this.store.setNextPreKeyId(startId + batchSize);

    const res = await this.transport.uploadKeyBundle({
      one_time_prekeys: preKeysDTO
    });
    logger.info('crypto', 'replenish_prekeys', '静默补充一次性预密钥完成', {
      user_id: this.userId,
      uploaded: preKeysDTO.length,
      remaining_count: res.remaining_count
    });
    return res.remaining_count;
  }

  private async generateAndStorePreKeyBatch(startId: number, count: number): Promise<OneTimePreKeyDTO[]> {
    const dtos: OneTimePreKeyDTO[] = [];
    for (let i = 0; i < count; i += 1) {
      const keyId = startId + i;
      const pk = await KeyHelper.generatePreKey(keyId);
      await this.store.storePreKey(keyId, pk.keyPair);
      dtos.push({
        key_id: keyId,
        public_key: arrayBufferToBase64(pk.keyPair.pubKey)
      });
    }
    return dtos;
  }

  async encrypt(peerId: number, plaintext: MessagePlaintext): Promise<EncryptedEnvelope> {
    return this.enqueuePeerOp(peerId, async () => {
      await this.ensureInitialized();
      const address = new SignalProtocolAddress(String(peerId), DEVICE_ID);
      const cipher = new SessionCipher(this.store, address);
      const plaintextBuf = utf8ToArrayBuffer(JSON.stringify(plaintext));

      let hadExistingSession = false;
      try {
        hadExistingSession = await cipher.hasOpenSession();
      } catch (err) {
        logger.warn(
          'crypto',
          'encrypt_corrupt_session',
          '检测到损坏的本地 Signal 会话记录，已清理并重建 X3DH 会话',
          { peer_id: peerId },
          err
        );
        await this.store.removeSession(address.toString());
        hadExistingSession = false;
      }
      if (!hadExistingSession) {
        await this.establishSessionWithPeer(peerId, address);
      }

      let encrypted;
      try {
        encrypted = await cipher.encrypt(plaintextBuf);
      } catch (err) {
        if (!hadExistingSession) {
          throw err;
        }
        // Bounded 1-time automatic X3DH session rebuild if the local ratchet session was corrupted
        logger.warn(
          'crypto',
          'encrypt_rebuild_session',
          '本地 Signal 会话加密失败，清理损坏会话并重建 X3DH 会话重试一次',
          { peer_id: peerId },
          err
        );
        await this.store.removeSession(address.toString());
        await this.establishSessionWithPeer(peerId, address);
        encrypted = await cipher.encrypt(plaintextBuf);
      }

      if (!encrypted.body) {
        throw new Error('Signal 加密返回空密文');
      }

      // Signal MessageType: 3 = PreKeyWhisperMessage -> wire 1; 1 = WhisperMessage -> wire 2
      const envelopeType: 1 | 2 = encrypted.type === 3 ? 1 : 2;
      return {
        envelopeType,
        ciphertext: binaryStringToBase64(encrypted.body)
      };
    });
  }

  async decrypt(peerId: number, envelopeType: number, ciphertext: string): Promise<MessagePlaintext> {
    return this.enqueuePeerOp(peerId, async () => {
      await this.ensureInitialized();
      const address = new SignalProtocolAddress(String(peerId), DEVICE_ID);
      const addrStr = address.toString();
      const cipher = new SessionCipher(this.store, address);

      const binaryBody = base64ToBinaryString(ciphertext);
      let decryptedBuf: ArrayBuffer;
      if (envelopeType === 1) {
        try {
          decryptedBuf = await cipher.decryptPreKeyWhisperMessage(binaryBody, 'binary');
        } catch (err) {
          if (!isRecoverableSessionError(err)) {
            throw err;
          }
          // Bounded 1-time recovery for PreKeySignalMessage when a stale session conflicts with peer key reset.
          // Snapshot previous session so tampered/forged packets can never wipe a healthy session.
          const prevSession = await this.store.loadSession(addrStr);
          if (!prevSession) {
            throw err;
          }
          logger.warn(
            'crypto',
            'decrypt_prekey_recover',
            'PreKeySignalMessage 解密与旧会话冲突，尝试重建会话重试一次',
            { peer_id: peerId },
            err
          );
          await this.store.removeSession(addrStr);
          try {
            decryptedBuf = await cipher.decryptPreKeyWhisperMessage(binaryBody, 'binary');
          } catch (retryErr) {
            await this.store.storeSession(addrStr, prevSession);
            throw retryErr;
          }
        }
      } else {
        decryptedBuf = await cipher.decryptWhisperMessage(binaryBody, 'binary');
      }

      const json = arrayBufferToUtf8(decryptedBuf);
      return parseDecryptedPlaintext(json);
    });
  }

  async getSafetyNumber(peerId: number): Promise<SafetyNumberInfo> {
    await this.ensureInitialized();
    const localIdentity = await this.store.getIdentityKeyPair();
    if (!localIdentity) {
      throw new Error('本机身份密钥未初始化');
    }

    let peerIdentityKey = await this.store.getPeerIdentityKey(peerId);
    if (!peerIdentityKey) {
      const bundle = await this.transport.fetchPeerKeyBundle(peerId, { readonly: true });
      const peerIdentityBuf = base64ToArrayBuffer(bundle.identity_pub_key);
      await this.store.saveIdentity(`${peerId}.${DEVICE_ID}`, peerIdentityBuf);
      peerIdentityKey = await this.store.getPeerIdentityKey(peerId);
    }
    if (!peerIdentityKey) {
      throw new Error('尚未获取到对方的身份公钥，请等待对方登录初始化密钥');
    }

    return computeSafetyNumber({
      localUserId: this.userId,
      localIdentityPubKey: localIdentity.pubKey,
      peerUserId: peerId,
      peerIdentityPubKey: peerIdentityKey
    });
  }

  private async establishSessionWithPeer(peerId: number, address: SignalProtocolAddress): Promise<void> {
    const bundle = await this.transport.fetchPeerKeyBundle(peerId);
    const builder = new SessionBuilder(this.store, address);

    await builder.processPreKey({
      registrationId: bundle.registration_id,
      identityKey: base64ToArrayBuffer(bundle.identity_pub_key),
      signedPreKey: {
        keyId: bundle.signed_prekey_id,
        publicKey: base64ToArrayBuffer(bundle.signed_prekey_pub),
        signature: base64ToArrayBuffer(bundle.signed_prekey_sig)
      },
      preKey: bundle.one_time_prekey
        ? {
            keyId: bundle.one_time_prekey.key_id,
            publicKey: base64ToArrayBuffer(bundle.one_time_prekey.public_key)
          }
        : undefined
    });

    logger.info('crypto', 'x3dh_handshake', '已完成 X3DH 首次密钥协商并建立双棘轮会话', {
      peer_id: peerId,
      used_otpk: Boolean(bundle.one_time_prekey)
    });
  }

  /**
   * Serializes Signal ratchet encrypt/decrypt operations per peerId to avoid concurrent ratchet races.
   */
  private enqueuePeerOp<T>(peerId: number, task: () => Promise<T>): Promise<T> {
    const prev = this.sessionQueues.get(peerId) ?? Promise.resolve();
    const next = prev.then(task, task);
    const settled = next.then(
      () => undefined,
      () => undefined
    );
    this.sessionQueues.set(peerId, settled);
    return next;
  }
}
