import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import { ConversationDAO } from '@/db/conversationDao';
import { MessageDAO } from '@/db/messageDao';
import {
  CRYPTO_MOTION_STORAGE_KEY,
  buildCryptoProof,
  getLastKeyBackupAt,
  keyBackupTimestampKey,
  loadCryptoMotionEnabled,
  recordLastKeyBackupAt,
  saveCryptoMotionEnabled,
  shouldPlayCryptoMotion
} from '@/utils/visualTrust';
import type { LocalMessage } from '@/types/message';

function makeLocalMessage(
  overrides: Partial<LocalMessage> & { id: string; peerId: number }
): LocalMessage {
  const createdAt = overrides.createdAt ?? 1_700_000_000_000;
  const contentType = overrides.contentType ?? 'text';
  return {
    id: overrides.id,
    serverMsgId: overrides.serverMsgId ?? `srv_${overrides.id}`,
    peerId: overrides.peerId,
    senderId: overrides.senderId ?? 1,
    direction: overrides.direction ?? 'out',
    contentType,
    plaintextPayload: overrides.plaintextPayload ?? {
      v: 1,
      type: contentType,
      text: `msg-${overrides.id}`,
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: overrides.status ?? 'sent',
    replyToId: overrides.replyToId ?? null,
    burnTtlSeconds: overrides.burnTtlSeconds ?? 0,
    burnAt: overrides.burnAt ?? null,
    isViewOnce: overrides.isViewOnce ?? false,
    viewOnceConsumed: overrides.viewOnceConsumed ?? false,
    cryptoProof: overrides.cryptoProof,
    createdAt
  };
}

describe('V1.3 Stage A: visualTrust, cryptoProof, safetyVerifiedDigits & motion preferences', () => {
  let db: ChatLocalDatabase;
  let messageDao: MessageDAO;
  let conversationDao: ConversationDAO;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    db = new ChatLocalDatabase(`v13_stage_a_test_${Date.now()}_${Math.random()}`);
    messageDao = new MessageDAO(db);
    conversationDao = new ConversationDAO(db);
    localStorage.clear();
  });

  afterEach(async () => {
    await db.delete();
    localStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia
    });
    vi.restoreAllMocks();
  });

  describe('buildCryptoProof', () => {
    it('keeps short ciphertext verbatim (<= 184 chars) and counts exact UTF-8 bytes', () => {
      const cipher = 'A'.repeat(184);
      const proof = buildCryptoProof(1, cipher);
      expect(proof.envelopeType).toBe(1);
      expect(proof.ciphertextPreview).toBe(cipher);
      expect(proof.ciphertextPreview.length).toBe(184);
      expect(proof.ciphertextBytes).toBe(184);
      expect(proof.mediaCipher).toBeUndefined();
      expect(proof.mediaSha256).toBeUndefined();
    });

    it('truncates long ciphertext (> 184 chars) to head 160 + ellipsis + tail 24 while keeping full byte size', () => {
      const head = 'H'.repeat(160);
      const middle = 'M'.repeat(100);
      const tail = 'T'.repeat(24);
      const fullCipher = `${head}${middle}${tail}`;

      const proof = buildCryptoProof(2, fullCipher);
      expect(proof.envelopeType).toBe(2);
      expect(proof.ciphertextPreview).toBe(`${head}…${tail}`);
      expect(proof.ciphertextPreview.length).toBe(185);
      expect(proof.ciphertextBytes).toBe(fullCipher.length);
    });

    it('normalizes non-1 envelope types to 2 and attaches AES-256-GCM metadata when mediaSha256 is provided', () => {
      const proof = buildCryptoProof(99, 'cipher-payload', '  abcdef0123456789  ');
      expect(proof.envelopeType).toBe(2);
      expect(proof.mediaCipher).toBe('AES-256-GCM');
      expect(proof.mediaSha256).toBe('abcdef0123456789');

      const noMedia = buildCryptoProof(2, 'cipher-payload', '   ');
      expect(noMedia.mediaCipher).toBeUndefined();
      expect(noMedia.mediaSha256).toBeUndefined();
    });
  });

  describe('MessageDAO.markRevoked zero-residual cryptoProof cleanup', () => {
    it('physically clears plaintext text and cryptoProof when revoking a message', async () => {
      const proof = buildCryptoProof(1, 'base64-ciphertext-snapshot-0123456789', 'deadbeef');
      await messageDao.put(
        makeLocalMessage({
          id: 'm_revoke_1',
          peerId: 42,
          cryptoProof: proof
        })
      );

      const before = await messageDao.getById('m_revoke_1');
      expect(before?.cryptoProof).toEqual(proof);

      const revoked = await messageDao.markRevoked('m_revoke_1');
      expect(revoked?.status).toBe('revoked');
      expect(revoked?.cryptoProof).toBeUndefined();
      expect(revoked?.plaintextPayload.text).toBe('');

      const persisted = await messageDao.getById('m_revoke_1');
      expect(persisted?.status).toBe('revoked');
      expect(persisted?.cryptoProof).toBeUndefined();
    });
  });

  describe('ConversationDAO.setSafetyVerifiedDigits', () => {
    it('persists verified 60-digit fingerprint and clears it when passed null or blank', async () => {
      await conversationDao.upsertFromContact({
        peer_id: 77,
        username: 'alice',
        nickname: 'Alice',
        avatar_url: '',
        bio: '',
        status: 1,
        created_at: new Date().toISOString()
      });

      const digits = '1234567890'.repeat(6);
      await conversationDao.setSafetyVerifiedDigits(77, `  ${digits}  `);

      let conv = await conversationDao.getByPeerId(77);
      expect(conv?.safetyVerifiedDigits).toBe(digits);

      await conversationDao.setSafetyVerifiedDigits(77, null);
      conv = await conversationDao.getByPeerId(77);
      expect(conv?.safetyVerifiedDigits).toBeNull();

      await conversationDao.setSafetyVerifiedDigits(77, digits);
      await conversationDao.setSafetyVerifiedDigits(77, '   ');
      conv = await conversationDao.getByPeerId(77);
      expect(conv?.safetyVerifiedDigits).toBeNull();
    });
  });

  describe('shouldPlayCryptoMotion & key backup timestamp', () => {
    it('defaults to enabled, respects user toggle in localStorage, and honors prefers-reduced-motion', () => {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn()
        }))
      });

      expect(loadCryptoMotionEnabled()).toBe(true);
      expect(shouldPlayCryptoMotion()).toBe(true);

      saveCryptoMotionEnabled(false);
      expect(localStorage.getItem(CRYPTO_MOTION_STORAGE_KEY)).toBe('0');
      expect(loadCryptoMotionEnabled()).toBe(false);
      expect(shouldPlayCryptoMotion()).toBe(false);
      expect(shouldPlayCryptoMotion(false)).toBe(false);

      saveCryptoMotionEnabled(true);
      expect(shouldPlayCryptoMotion()).toBe(true);
      expect(shouldPlayCryptoMotion(true)).toBe(false);

      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: query === '(prefers-reduced-motion: reduce)',
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn()
        }))
      });
      expect(shouldPlayCryptoMotion()).toBe(false);
    });

    it('stores and retrieves per-user last key backup timestamp cleanly', () => {
      expect(getLastKeyBackupAt(101)).toBeNull();
      const ts = 1_760_000_123_456;
      recordLastKeyBackupAt(101, ts);
      expect(localStorage.getItem(keyBackupTimestampKey(101))).toBe(String(ts));
      expect(getLastKeyBackupAt(101)).toBe(ts);
      expect(getLastKeyBackupAt(202)).toBeNull();
    });
  });
});
