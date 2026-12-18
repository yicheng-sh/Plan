import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluateLockFailure,
  getRemainingCooldownSeconds,
  hashAppPasscode,
  LOCK_COOLDOWN_MS,
  MAX_LOCK_FAILED_ATTEMPTS,
  verifyAppPasscode
} from '@/utils/privacyLock';
import { deleteChatLocalDB } from '@/db/index';
import { getConversationDAO } from '@/db/conversationDao';
import { getMessageDAO } from '@/db/messageDao';
import { PassthroughCryptoProvider } from '@/crypto/passthroughProvider';
import { CONTACT_STATUS_NORMAL } from '@/types/contact';
import type { LocalMessage, MessagePlaintext } from '@/types/message';

describe('V1.4 Stage 3: PIN lock 5-failure 30s cooldown & E2EE pin_update lifecycle', () => {
  afterEach(async () => {
    await deleteChatLocalDB(9301);
  });

  it('hashes 6-digit PIN with PBKDF2-SHA256 + 16-byte salt and triggers 30s cooldown on 5th consecutive failure', async () => {
    const { saltB64, hashB64 } = await hashAppPasscode('654321');
    expect(saltB64.length).toBeGreaterThan(10);
    expect(hashB64.length).toBeGreaterThan(20);
    expect(await verifyAppPasscode('654321', saltB64, hashB64)).toBe(true);
    expect(await verifyAppPasscode('111111', saltB64, hashB64)).toBe(false);

    const baseNow = 1_700_000_000_000;
    let failed = 0;
    for (let i = 1; i < MAX_LOCK_FAILED_ATTEMPTS; i += 1) {
      const res = evaluateLockFailure(failed, baseNow);
      expect(res.triggeredCooldown).toBe(false);
      expect(res.lockoutUntilMs).toBe(0);
      expect(res.failedAttempts).toBe(i);
      failed = res.failedAttempts;
    }

    // 5th consecutive failure triggers 30s cooldown
    const fifth = evaluateLockFailure(failed, baseNow);
    expect(fifth.triggeredCooldown).toBe(true);
    expect(fifth.failedAttempts).toBe(0);
    expect(fifth.lockoutUntilMs).toBe(baseNow + LOCK_COOLDOWN_MS);
    expect(getRemainingCooldownSeconds(fifth.lockoutUntilMs, baseNow)).toBe(30);
    expect(getRemainingCooldownSeconds(fifth.lockoutUntilMs, baseNow + 12_500)).toBe(18);
    expect(getRemainingCooldownSeconds(fifth.lockoutUntilMs, baseNow + LOCK_COOLDOWN_MS)).toBe(0);
  });

  it('roundtrips E2EE pin_update control frame and auto-clears pinnedMessageId when revoked or burned', async () => {
    const cryptoProvider = new PassthroughCryptoProvider();
    const pinEnvelope: MessagePlaintext = {
      v: 1,
      type: 'pin_update',
      text: 'Important meeting at 15:00',
      reply_to: null,
      burn_ttl: 0,
      view_once: false,
      pin_target_id: 'msg-pin-target-1'
    };

    const encrypted = await cryptoProvider.encrypt(200, pinEnvelope);
    const decrypted = await cryptoProvider.decrypt(200, encrypted.envelopeType, encrypted.ciphertext);
    expect(decrypted.type).toBe('pin_update');
    expect(decrypted.pin_target_id).toBe('msg-pin-target-1');
    expect(decrypted.text).toBe('Important meeting at 15:00');

    // Unpin control frame preserves explicit null pin_target_id
    const unpinEnc = await cryptoProvider.encrypt(200, {
      ...pinEnvelope,
      text: '',
      pin_target_id: null
    });
    const unpinDec = await cryptoProvider.decrypt(200, unpinEnc.envelopeType, unpinEnc.ciphertext);
    expect(unpinDec.type).toBe('pin_update');
    expect(unpinDec.pin_target_id).toBeNull();

    // Persist pinned message in Dexie v4 conversations table
    const convDAO = getConversationDAO(9301);
    const msgDAO = getMessageDAO(9301);

    await convDAO.upsertFromContact({
      peer_id: 200,
      username: 'bob_pin',
      nickname: 'Bob',
      avatar_url: '',
      bio: '',
      status: CONTACT_STATUS_NORMAL,
      created_at: new Date().toISOString()
    });

    const msg: LocalMessage = {
      id: 'msg-pin-target-1',
      serverMsgId: 'srv-pin-1',
      peerId: 200,
      senderId: 9301,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'Important meeting at 15:00',
        reply_to: null,
        burn_ttl: 5,
        view_once: false
      },
      status: 'read',
      replyToId: null,
      burnTtlSeconds: 5,
      burnAt: Date.now() - 1000,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt: Date.now()
    };
    await msgDAO.put(msg);

    await convDAO.setPinnedMessage(200, msg.id, 'Important meeting at 15:00');
    const pinnedConv = await convDAO.getByPeerId(200);
    expect(pinnedConv?.pinnedMessageId).toBe('msg-pin-target-1');
    expect(pinnedConv?.pinnedPreview).toBe('Important meeting at 15:00');

    // Editing the pinned message keeps pinnedPreview in sync
    expect(await convDAO.updatePinnedPreviewIfMatches(200, 'other-msg', 'Ignored')).toBe(false);
    expect(
      await convDAO.updatePinnedPreviewIfMatches(200, msg.id, 'Updated meeting at 16:30')
    ).toBe(true);
    expect((await convDAO.getByPeerId(200))?.pinnedPreview).toBe('Updated meeting at 16:30');

    // Unrelated ID does not clear pinned message
    expect(await convDAO.clearPinnedMessageIfMatches(200, ['other-msg-id'])).toBe(false);
    expect((await convDAO.getByPeerId(200))?.pinnedMessageId).toBe('msg-pin-target-1');

    // Burn or revoke matching pinned ID automatically clears pinned bar
    const expired = await msgDAO.findExpiredBurnMessages(Date.now());
    const expiredIds = expired.map((m) => m.id);
    expect(expiredIds).toContain('msg-pin-target-1');
    await msgDAO.deleteLocalBatch(expiredIds);
    expect(await convDAO.clearPinnedMessageIfMatches(200, expiredIds)).toBe(true);

    const clearedConv = await convDAO.getByPeerId(200);
    expect(clearedConv?.pinnedMessageId).toBeNull();
    expect(clearedConv?.pinnedPreview).toBe('');
  });
});
