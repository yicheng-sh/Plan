import type {
  KeyPairType,
  SessionRecordType,
  StorageType
} from '@privacyresearch/libsignal-protocol-typescript';
import type { ChatLocalDatabase } from '@/db/index';
import {
  arrayBufferToBase64,
  arrayBuffersEqual,
  base64ToArrayBuffer
} from '@/crypto/encoding';

export type IdentityChangedCallback = (
  peerId: number,
  previousPubKeyB64: string,
  newPubKeyB64: string
) => void;

interface SerializedKeyPair {
  pubKey: string;
  privKey: string;
}

interface SerializedSignedPreKeyMeta {
  keyId: number;
  pubKey: string;
  signature: string;
}

const KEY_IDENTITY_PAIR = 'identityKeyPair';
const KEY_REGISTRATION_ID = 'registrationId';
const KEY_SIGNED_PREKEY_META = 'signedPreKeyMeta';
const KEY_NEXT_PREKEY_ID = 'nextPreKeyId';
const KEY_BUNDLE_SYNC_VERSION = 'bundleSyncVersion';

function extractPeerIdFromIdentifier(identifier: string): number {
  const base = identifier.split('.')[0];
  const parsed = Number.parseInt(base, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function serializeKeyPair(kp: KeyPairType): string {
  const payload: SerializedKeyPair = {
    pubKey: arrayBufferToBase64(kp.pubKey),
    privKey: arrayBufferToBase64(kp.privKey)
  };
  return JSON.stringify(payload);
}

function deserializeKeyPair(raw: string): KeyPairType {
  const parsed = JSON.parse(raw) as SerializedKeyPair;
  return {
    pubKey: base64ToArrayBuffer(parsed.pubKey),
    privKey: base64ToArrayBuffer(parsed.privKey)
  };
}

/**
 * Dexie.js-backed Signal Protocol StorageType.
 * Private keys and Double Ratchet sessions never leave local IndexedDB.
 */
export class DexieSignalStore implements StorageType {
  private readonly db: ChatLocalDatabase;
  private onIdentityChanged?: IdentityChangedCallback;
  private notifiedChanges = new Set<string>();

  constructor(db: ChatLocalDatabase, onIdentityChanged?: IdentityChangedCallback) {
    this.db = db;
    this.onIdentityChanged = onIdentityChanged;
  }

  setIdentityChangedCallback(cb?: IdentityChangedCallback): void {
    this.onIdentityChanged = cb;
  }

  async putIdentityKeyPair(keyPair: KeyPairType): Promise<void> {
    await this.db.identity.put({
      key: KEY_IDENTITY_PAIR,
      value: serializeKeyPair(keyPair)
    });
  }

  async getIdentityKeyPair(): Promise<KeyPairType | undefined> {
    const row = await this.db.identity.get(KEY_IDENTITY_PAIR);
    return row ? deserializeKeyPair(row.value) : undefined;
  }

  async putLocalRegistrationId(registrationId: number): Promise<void> {
    await this.db.identity.put({
      key: KEY_REGISTRATION_ID,
      value: String(registrationId)
    });
  }

  async getLocalRegistrationId(): Promise<number | undefined> {
    const row = await this.db.identity.get(KEY_REGISTRATION_ID);
    return row ? Number.parseInt(row.value, 10) : undefined;
  }

  async putSignedPreKeyMeta(meta: SerializedSignedPreKeyMeta): Promise<void> {
    await this.db.identity.put({
      key: KEY_SIGNED_PREKEY_META,
      value: JSON.stringify(meta)
    });
  }

  async getSignedPreKeyMeta(): Promise<SerializedSignedPreKeyMeta | undefined> {
    const row = await this.db.identity.get(KEY_SIGNED_PREKEY_META);
    return row ? (JSON.parse(row.value) as SerializedSignedPreKeyMeta) : undefined;
  }

  async getNextPreKeyId(): Promise<number> {
    const row = await this.db.identity.get(KEY_NEXT_PREKEY_ID);
    return row ? Number.parseInt(row.value, 10) : 1;
  }

  async setNextPreKeyId(nextId: number): Promise<void> {
    await this.db.identity.put({
      key: KEY_NEXT_PREKEY_ID,
      value: String(nextId)
    });
  }

  async getBundleSyncVersion(): Promise<string | null> {
    const row = await this.db.identity.get(KEY_BUNDLE_SYNC_VERSION);
    return row ? row.value : null;
  }

  async setBundleSyncVersion(version: string): Promise<void> {
    await this.db.identity.put({
      key: KEY_BUNDLE_SYNC_VERSION,
      value: version
    });
  }

  async getPeerIdentityKey(peerId: number): Promise<ArrayBuffer | undefined> {
    const row = await this.db.identity.get(`peerIdentity:${peerId}`);
    return row ? base64ToArrayBuffer(row.value) : undefined;
  }

  async getPeerIdentityKeyB64(peerId: number): Promise<string | undefined> {
    const row = await this.db.identity.get(`peerIdentity:${peerId}`);
    return row?.value;
  }

  async removePeerIdentityKey(peerId: number): Promise<void> {
    await this.db.identity.delete(`peerIdentity:${peerId}`);
    const prefix = `${peerId}:`;
    for (const entry of Array.from(this.notifiedChanges)) {
      if (entry.startsWith(prefix)) {
        this.notifiedChanges.delete(entry);
      }
    }
  }

  async isTrustedIdentity(
    identifier: string,
    identityKey: ArrayBuffer
  ): Promise<boolean> {
    const peerId = extractPeerIdFromIdentifier(identifier);
    if (!peerId) return true;
    const existing = await this.getPeerIdentityKey(peerId);
    if (!existing) {
      return true;
    }
    if (!arrayBuffersEqual(existing, identityKey)) {
      const prevB64 = arrayBufferToBase64(existing);
      const nextB64 = arrayBufferToBase64(identityKey);
      await this.db.identity.put({
        key: `peerIdentity:${peerId}`,
        value: nextB64
      });
      this.notifyIdentityChangeOnce(peerId, prevB64, nextB64);
    }
    // Trust-on-first-use with explicit prominent Safety Number change warning per PRD.
    return true;
  }

  async saveIdentity(
    encodedAddress: string,
    publicKey: ArrayBuffer
  ): Promise<boolean> {
    const peerId = extractPeerIdFromIdentifier(encodedAddress);
    if (!peerId) return false;
    const key = `peerIdentity:${peerId}`;
    const nextB64 = arrayBufferToBase64(publicKey);
    const existing = await this.db.identity.get(key);

    await this.db.identity.put({ key, value: nextB64 });

    if (existing && existing.value !== nextB64) {
      this.notifyIdentityChangeOnce(peerId, existing.value, nextB64);
      return true;
    }
    return false;
  }

  async loadPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    const row = await this.db.identity.get(`prekey:${keyId}`);
    return row ? deserializeKeyPair(row.value) : undefined;
  }

  async storePreKey(keyId: string | number, keyPair: KeyPairType): Promise<void> {
    await this.db.identity.put({
      key: `prekey:${keyId}`,
      value: serializeKeyPair(keyPair)
    });
  }

  async removePreKey(keyId: string | number): Promise<void> {
    await this.db.identity.delete(`prekey:${keyId}`);
  }

  async loadSignedPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    const row = await this.db.identity.get(`signedPreKey:${keyId}`);
    return row ? deserializeKeyPair(row.value) : undefined;
  }

  async storeSignedPreKey(keyId: string | number, keyPair: KeyPairType): Promise<void> {
    await this.db.identity.put({
      key: `signedPreKey:${keyId}`,
      value: serializeKeyPair(keyPair)
    });
  }

  async removeSignedPreKey(keyId: string | number): Promise<void> {
    await this.db.identity.delete(`signedPreKey:${keyId}`);
  }

  async loadSession(encodedAddress: string): Promise<SessionRecordType | undefined> {
    const row = await this.db.signal_sessions.get(encodedAddress);
    return row?.record;
  }

  async storeSession(encodedAddress: string, record: SessionRecordType): Promise<void> {
    await this.db.signal_sessions.put({
      address: encodedAddress,
      record
    });
  }

  async removeSession(encodedAddress: string): Promise<void> {
    await this.db.signal_sessions.delete(encodedAddress);
  }

  /**
   * Removes all Signal ratchet sessions for a peer across device IDs while strictly
   * preserving `identity` (including cached peerIdentity), `messages`, and `conversations`.
   */
  async removeAllSessionsForPeer(peerId: number): Promise<void> {
    await this.db.signal_sessions.where('address').startsWith(`${peerId}.`).delete();
  }

  private notifyIdentityChangeOnce(peerId: number, prevB64: string, nextB64: string): void {
    const dedupKey = `${peerId}:${prevB64}->${nextB64}`;
    if (this.notifiedChanges.has(dedupKey)) return;
    this.notifiedChanges.add(dedupKey);
    this.onIdentityChanged?.(peerId, prevB64, nextB64);
  }
}
