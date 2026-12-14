import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import {
  SignalCryptoProvider,
  type KeyServerTransport
} from '@/crypto/signalProvider';
import {
  exportEncryptedKeyBackup,
  importEncryptedKeyBackup
} from '@/crypto/keyBackup';
import type {
  OneTimePreKeyDTO,
  PreKeyBundleResponse,
  UploadKeyBundlePayload
} from '@/types/crypto';
import type { MessagePlaintext } from '@/types/message';

/**
 * In-memory zero-knowledge key server matching Go backend semantics (atomic OTPK pop).
 */
class MockKeyServer {
  private deviceKeys = new Map<
    number,
    {
      registration_id: number;
      identity_pub_key: string;
      signed_prekey_id: number;
      signed_prekey_pub: string;
      signed_prekey_sig: string;
    }
  >();
  private preKeys = new Map<number, OneTimePreKeyDTO[]>();

  transportFor(userId: number): KeyServerTransport {
    return {
      uploadKeyBundle: async (payload: UploadKeyBundlePayload) => {
        if (payload.identity_pub_key && payload.registration_id && payload.signed_prekey_id) {
          this.deviceKeys.set(userId, {
            registration_id: payload.registration_id,
            identity_pub_key: payload.identity_pub_key,
            signed_prekey_id: payload.signed_prekey_id,
            signed_prekey_pub: payload.signed_prekey_pub ?? '',
            signed_prekey_sig: payload.signed_prekey_sig ?? ''
          });
        }
        const existing = this.preKeys.get(userId) ?? [];
        for (const k of payload.one_time_prekeys ?? []) {
          if (!existing.some((e) => e.key_id === k.key_id)) {
            existing.push(k);
          }
        }
        this.preKeys.set(userId, existing);
        return { remaining_count: existing.length };
      },
      fetchPeerKeyBundle: async (targetUserId: number): Promise<PreKeyBundleResponse> => {
        const dk = this.deviceKeys.get(targetUserId);
        if (!dk) {
          throw new Error('bundle not found');
        }
        const pool = this.preKeys.get(targetUserId) ?? [];
        const otpk = pool.shift() ?? null;
        return {
          user_id: targetUserId,
          ...dk,
          one_time_prekey: otpk
        };
      },
      fetchPreKeyCount: async () => {
        return { remaining_count: (this.preKeys.get(userId) ?? []).length };
      }
    };
  }
}

function makeTextPayload(text: string): MessagePlaintext {
  return {
    v: 1,
    type: 'text',
    text,
    reply_to: null,
    burn_ttl: 0,
    view_once: false
  };
}

describe('Module 4: SignalCryptoProvider (X3DH + Double Ratchet + Safety Number + Tamper Rejection)', () => {
  let aliceDb: ChatLocalDatabase;
  let bobDb: ChatLocalDatabase;
  let keyServer: MockKeyServer;

  beforeEach(() => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    aliceDb = new ChatLocalDatabase(`AliceE2EE_${suffix}`);
    bobDb = new ChatLocalDatabase(`BobE2EE_${suffix}`);
    keyServer = new MockKeyServer();
  });

  afterEach(async () => {
    aliceDb.close();
    bobDb.close();
    await aliceDb.delete();
    await bobDb.delete();
  });

  it('completes X3DH handshake + bidirectional Double Ratchet, emits unreadable ciphertext, and rejects tampered bytes', async () => {
    const alice = new SignalCryptoProvider({
      userId: 101,
      db: aliceDb,
      transport: keyServer.transportFor(101)
    });
    const bob = new SignalCryptoProvider({
      userId: 202,
      db: bobDb,
      transport: keyServer.transportFor(202)
    });

    await alice.ensureInitialized();
    await bob.ensureInitialized();

    // 1. First message from Alice -> Bob uses X3DH PreKeyWhisperMessage (envelopeType = 1)
    const secretText = 'TopSecret-E2EE-明文绝不泄露-987654';
    const env1 = await alice.encrypt(202, makeTextPayload(secretText));
    expect(env1.envelopeType).toBe(1);
    expect(env1.ciphertext).not.toContain('TopSecret');
    expect(env1.ciphertext).not.toContain('987654');
    // Confirm decoded raw bytes do not contain plaintext substring
    expect(atob(env1.ciphertext)).not.toContain('TopSecret');

    // 2. Tampering a single byte of ciphertext MUST fail decryption cleanly
    const rawBytes = Array.from(atob(env1.ciphertext), (ch) => ch.charCodeAt(0));
    rawBytes[Math.floor(rawBytes.length / 2)] ^= 0xff;
    const tamperedB64 = btoa(String.fromCharCode(...rawBytes));
    await expect(bob.decrypt(101, env1.envelopeType, tamperedB64)).rejects.toThrow();

    // 3. Original untampered ciphertext decrypts identically on Bob
    const dec1 = await bob.decrypt(101, env1.envelopeType, env1.ciphertext);
    expect(dec1.text).toBe(secretText);

    // 4. Bob replies to Alice via Double Ratchet WhisperMessage (envelopeType = 2)
    const replyText = 'Bob 已收到端对端加密消息 🔐';
    const env2 = await bob.encrypt(101, makeTextPayload(replyText));
    expect(env2.envelopeType).toBe(2);
    const dec2 = await alice.decrypt(202, env2.envelopeType, env2.ciphertext);
    expect(dec2.text).toBe(replyText);

    // 5. Alice sends another message (ratchet advances; envelopeType = 2)
    const env3 = await alice.encrypt(202, makeTextPayload('Forward secrecy check #3'));
    expect(env3.envelopeType).toBe(2);
    const dec3 = await bob.decrypt(101, env3.envelopeType, env3.ciphertext);
    expect(dec3.text).toBe('Forward secrecy check #3');

    // 6. Both parties compute the EXACT SAME 60-digit Safety Number
    const snAlice = await alice.getSafetyNumber(202);
    const snBob = await bob.getSafetyNumber(101);
    expect(snAlice.digits).toHaveLength(60);
    expect(snAlice.groups).toHaveLength(12);
    expect(snAlice.digits).toBe(snBob.digits);
    expect(snAlice.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('detects peer identity key change and triggers safety warning callback', async () => {
    const warnings: number[] = [];
    const alice = new SignalCryptoProvider({
      userId: 101,
      db: aliceDb,
      transport: keyServer.transportFor(101),
      onIdentityChanged: (peerId) => warnings.push(peerId)
    });
    const bobOld = new SignalCryptoProvider({
      userId: 202,
      db: bobDb,
      transport: keyServer.transportFor(202)
    });

    await alice.ensureInitialized();
    await bobOld.ensureInitialized();

    const first = await alice.encrypt(202, makeTextPayload('hello old bob'));
    await bobOld.decrypt(101, first.envelopeType, first.ciphertext);
    expect(warnings).toEqual([]);

    // Bob wipes his device and registers a brand new identity keypair
    const bobNewDb = new ChatLocalDatabase(`BobNewDevice_${Date.now()}`);
    try {
      const bobNew = new SignalCryptoProvider({
        userId: 202,
        db: bobNewDb,
        transport: keyServer.transportFor(202)
      });
      await bobNew.ensureInitialized();

      const fromNewBob = await bobNew.encrypt(101, makeTextPayload('hi from new device'));
      const dec = await alice.decrypt(202, fromNewBob.envelopeType, fromNewBob.ciphertext);
      expect(dec.text).toBe('hi from new device');
      expect(warnings).toEqual([202]);
    } finally {
      bobNewDb.close();
      await bobNewDb.delete();
    }
  });

  it('exports encrypted PBKDF2 + AES-GCM key backup, rejects wrong passphrase, and restores after cache wipe', async () => {
    const alice = new SignalCryptoProvider({
      userId: 101,
      db: aliceDb,
      transport: keyServer.transportFor(101)
    });
    const bob = new SignalCryptoProvider({
      userId: 202,
      db: bobDb,
      transport: keyServer.transportFor(202)
    });

    await alice.ensureInitialized();
    await bob.ensureInitialized();

    // Establish active Double Ratchet session between Alice and Bob
    const m1 = await alice.encrypt(202, makeTextPayload('before backup'));
    expect((await bob.decrypt(101, m1.envelopeType, m1.ciphertext)).text).toBe('before backup');

    // Export Alice's encrypted backup (use 10000 iterations in test for speed; default is 310000)
    const backup = await exportEncryptedKeyBackup(aliceDb, 101, 'MySuperBackupPass!2026', 10000);
    expect(backup.format).toBe('cipherchat-key-backup');
    expect(backup.cipher).toBe('AES-256-GCM');

    // Wipe Alice's browser IndexedDB completely
    await aliceDb.identity.clear();
    await aliceDb.signal_sessions.clear();

    // Wrong passphrase must fail AES-GCM authentication
    await expect(
      importEncryptedKeyBackup(aliceDb, 101, backup, 'WrongPassphrase!999')
    ).rejects.toThrow();

    // Correct passphrase restores identity + sessions
    const restored = await importEncryptedKeyBackup(aliceDb, 101, backup, 'MySuperBackupPass!2026');
    expect(restored.identityCount).toBeGreaterThan(0);
    expect(restored.sessionCount).toBeGreaterThan(0);

    // Restored Alice continues existing Double Ratchet session with Bob seamlessly!
    const aliceRestored = new SignalCryptoProvider({
      userId: 101,
      db: aliceDb,
      transport: keyServer.transportFor(101)
    });
    const m2 = await bob.encrypt(101, makeTextPayload('after browser wipe restore'));
    const dec2 = await aliceRestored.decrypt(202, m2.envelopeType, m2.ciphertext);
    expect(dec2.text).toBe('after browser wipe restore');
  });
});
