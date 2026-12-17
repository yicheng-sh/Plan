import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import { MessageDAO } from '@/db/messageDao';
import {
  decryptMediaBytes,
  encryptMediaBytes,
  formatAudioDuration,
  isAudioMime,
  MediaIntegrityError
} from '@/crypto/mediaCrypto';
import { formatVoiceTimer } from '@/composables/useVoiceRecorder';
import {
  buildPrivacyNotificationPayload,
  loadNotificationSettings,
  saveNotificationSettings,
  shouldTriggerPrivacyNotification
} from '@/utils/notification';
import { setAppLocale } from '@/i18n/index';
import type { LocalMessage, MessagePlaintext } from '@/types/message';

function buildLocalMessage(overrides: Partial<LocalMessage> & { id: string; peerId: number }): LocalMessage {
  const createdAt = overrides.createdAt ?? 1_700_000_000_000;
  const contentType = overrides.contentType ?? 'text';
  const plaintextPayload: MessagePlaintext = overrides.plaintextPayload ?? {
    v: 1,
    type: contentType,
    text: '',
    reply_to: null,
    burn_ttl: overrides.burnTtlSeconds ?? 0,
    view_once: false
  };
  return {
    id: overrides.id,
    serverMsgId: overrides.serverMsgId ?? `srv_${overrides.id}`,
    peerId: overrides.peerId,
    senderId: overrides.senderId ?? 1,
    direction: overrides.direction ?? 'out',
    contentType,
    plaintextPayload,
    status: overrides.status ?? 'delivered',
    replyToId: overrides.replyToId ?? null,
    burnTtlSeconds: overrides.burnTtlSeconds ?? 0,
    burnAt: overrides.burnAt ?? null,
    isViewOnce: overrides.isViewOnce ?? false,
    viewOnceConsumed: overrides.viewOnceConsumed ?? false,
    editedAt: overrides.editedAt ?? null,
    createdAt
  };
}

describe('V1.1 Module 2: Local Zero-Knowledge Full-Text Search', () => {
  let db: ChatLocalDatabase;
  let dao: MessageDAO;

  beforeEach(() => {
    db = new ChatLocalDatabase(`SearchV11_${Date.now()}_${Math.random().toString(16).slice(2)}`);
    dao = new MessageDAO(db);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('matches text & attachment filenames case-insensitively, scopes by peerId, and excludes revoked/system/burned rows', async () => {
    const now = 1_700_000_100_000;

    await dao.put(
      buildLocalMessage({
        id: 'm-text-1',
        peerId: 10,
        createdAt: now - 5000,
        plaintextPayload: {
          v: 1,
          type: 'text',
          text: 'Meeting Agenda: Signal Protocol Audit',
          reply_to: null,
          burn_ttl: 0,
          view_once: false
        }
      })
    );
    await dao.put(
      buildLocalMessage({
        id: 'm-file-1',
        peerId: 20,
        contentType: 'file',
        createdAt: now - 2000,
        plaintextPayload: {
          v: 1,
          type: 'file',
          text: '',
          reply_to: null,
          burn_ttl: 0,
          view_once: false,
          media: {
            object_key: 'abc.enc',
            file_key_b64: 'k',
            iv_b64: 'i',
            sha256: 's',
            mime: 'application/pdf',
            name: 'Signal_Whitepaper.pdf',
            size: 2048
          }
        }
      })
    );
    await dao.put(
      buildLocalMessage({
        id: 'm-revoked',
        peerId: 10,
        status: 'revoked',
        createdAt: now - 1000,
        plaintextPayload: {
          v: 1,
          type: 'text',
          text: 'Signal revoked leak',
          reply_to: null,
          burn_ttl: 0,
          view_once: false
        }
      })
    );
    await dao.put(
      buildLocalMessage({
        id: 'm-system',
        peerId: 10,
        contentType: 'system',
        createdAt: now - 900,
        plaintextPayload: {
          v: 1,
          type: 'system',
          text: 'Signal system notice',
          reply_to: null,
          burn_ttl: 0,
          view_once: false
        }
      })
    );
    await dao.put(
      buildLocalMessage({
        id: 'm-burned',
        peerId: 10,
        burnTtlSeconds: 5,
        burnAt: now - 100,
        createdAt: now - 800,
        plaintextPayload: {
          v: 1,
          type: 'text',
          text: 'Signal already burned secret',
          reply_to: null,
          burn_ttl: 5,
          view_once: false
        }
      })
    );

    // Global search ordered descending by createdAt
    const globalRes = await dao.searchMessages('signal', { nowMs: now });
    expect(globalRes.map((m) => m.id)).toEqual(['m-file-1', 'm-text-1']);

    // Conversation-scoped search
    const peerRes = await dao.searchMessages('SIGNAL', { peerId: 10, nowMs: now });
    expect(peerRes.map((m) => m.id)).toEqual(['m-text-1']);

    // Empty/whitespace query returns empty array
    expect(await dao.searchMessages('   ')).toEqual([]);
  });
});

describe('V1.1 Module 3: E2EE Message Editing', () => {
  let db: ChatLocalDatabase;
  let dao: MessageDAO;

  beforeEach(() => {
    db = new ChatLocalDatabase(`EditV11_${Date.now()}_${Math.random().toString(16).slice(2)}`);
    dao = new MessageDAO(db);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('edits text in place, sets editedAt, preserves burnTtlSeconds/burnAt, and rejects forged or invalid edits', async () => {
    const t0 = 1_700_000_000_000;
    const burnDeadline = t0 + 30_000;

    await dao.put(
      buildLocalMessage({
        id: 'msg-1',
        peerId: 2,
        senderId: 1,
        direction: 'out',
        burnTtlSeconds: 30,
        burnAt: burnDeadline,
        createdAt: t0,
        plaintextPayload: {
          v: 1,
          type: 'text',
          text: 'Original typo text',
          reply_to: null,
          burn_ttl: 30,
          view_once: false
        }
      })
    );

    // Reject forged edit from another senderId
    const forged = await dao.editMessageText('msg-1', 'Hacked text', t0 + 5000, 999);
    expect(forged).toBeUndefined();
    expect((await dao.getById('msg-1'))?.plaintextPayload.text).toBe('Original typo text');

    // Reject empty or > 4000 char edit
    expect(await dao.editMessageText('msg-1', '   ', t0 + 5000, 1)).toBeUndefined();
    expect(await dao.editMessageText('msg-1', 'a'.repeat(4001), t0 + 5000, 1)).toBeUndefined();

    // Valid edit updates text & editedAt while preserving burnTtlSeconds & burnAt
    const edited = await dao.editMessageText('msg-1', '  Corrected text  ', t0 + 6000, 1);
    expect(edited).toBeDefined();
    expect(edited?.plaintextPayload.text).toBe('Corrected text');
    expect(edited?.editedAt).toBe(t0 + 6000);
    expect(edited?.burnTtlSeconds).toBe(30);
    expect(edited?.burnAt).toBe(burnDeadline);

    // Revoked message cannot be edited
    await dao.markRevoked('msg-1');
    expect(await dao.editMessageText('msg-1', 'Edit after revoke', t0 + 9000, 1)).toBeUndefined();
  });
});

describe('V1.1 Module 4: Encrypted Voice Notes metadata & AES-256-GCM round-trip', () => {
  it('encrypts/decrypts audio bytes with SHA-256 tamper protection and formats durations', async () => {
    expect(isAudioMime('audio/webm;codecs=opus')).toBe(true);
    expect(isAudioMime('audio/mp4')).toBe(true);
    expect(isAudioMime('image/png')).toBe(false);
    expect(formatAudioDuration(12)).toBe('0:12');
    expect(formatAudioDuration(75)).toBe('1:15');
    expect(formatVoiceTimer(65)).toBe('01:05');

    // Simulate synthetic WebM/Opus payload bytes
    const rawAudio = new Uint8Array(1024);
    for (let i = 0; i < rawAudio.length; i += 1) {
      rawAudio[i] = (i * 31) & 0xff;
    }

    const encrypted = await encryptMediaBytes(rawAudio.buffer);
    const audioEnvelope: MessagePlaintext = {
      v: 1,
      type: 'audio',
      text: '',
      reply_to: null,
      burn_ttl: 10,
      view_once: false,
      media: {
        object_key: 'voice-uuid.enc',
        file_key_b64: encrypted.fileKeyB64,
        iv_b64: encrypted.ivB64,
        sha256: encrypted.sha256Hex,
        mime: 'audio/webm;codecs=opus',
        name: 'voice_1.webm',
        size: rawAudio.byteLength,
        duration_sec: 12
      }
    };

    expect(audioEnvelope.media?.duration_sec).toBe(12);
    const decrypted = await decryptMediaBytes(encrypted.ciphertext.buffer as ArrayBuffer, {
      fileKeyB64: encrypted.fileKeyB64,
      ivB64: encrypted.ivB64,
      expectedSha256Hex: encrypted.sha256Hex
    });
    expect(new Uint8Array(decrypted)).toEqual(rawAudio);

    // Flip 1 byte in encrypted audio -> rejected by SHA-256 integrity check
    const tampered = new Uint8Array(encrypted.ciphertext);
    tampered[0] ^= 0xff;
    await expect(
      decryptMediaBytes(tampered.buffer, {
        fileKeyB64: encrypted.fileKeyB64,
        ivB64: encrypted.ivB64,
        expectedSha256Hex: encrypted.sha256Hex
      })
    ).rejects.toThrow(MediaIntegrityError);
  });
});

describe('V1.1 Module 5: Strict Privacy Desktop Notifications', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('triggers only for unmuted background real messages and NEVER exposes sender or plaintext', () => {
    // Defaults to disabled
    expect(loadNotificationSettings()).toEqual({ desktopEnabled: false, soundEnabled: false });

    saveNotificationSettings({ desktopEnabled: true, soundEnabled: true });
    const settings = loadNotificationSettings();
    expect(settings).toEqual({ desktopEnabled: true, soundEnabled: true });

    // Foreground & focused -> NO notification
    expect(
      shouldTriggerPrivacyNotification({
        settings,
        isDocumentHidden: false,
        isWindowFocused: true,
        isConversationMuted: false,
        contentType: 'text'
      })
    ).toEqual({ notifyDesktop: false, playSound: false });

    // Background + unmuted + text/audio -> triggers
    expect(
      shouldTriggerPrivacyNotification({
        settings,
        isDocumentHidden: true,
        isWindowFocused: false,
        isConversationMuted: false,
        contentType: 'audio'
      })
    ).toEqual({ notifyDesktop: true, playSound: true });

    // Muted conversation -> NEVER triggers
    expect(
      shouldTriggerPrivacyNotification({
        settings,
        isDocumentHidden: true,
        isWindowFocused: false,
        isConversationMuted: true,
        contentType: 'text'
      })
    ).toEqual({ notifyDesktop: false, playSound: false });

    // System / edit / burn_timer_update -> NEVER triggers
    for (const ctrlType of ['system', 'edit', 'burn_timer_update'] as const) {
      expect(
        shouldTriggerPrivacyNotification({
          settings,
          isDocumentHidden: true,
          isWindowFocused: false,
          isConversationMuted: false,
          contentType: ctrlType
        })
      ).toEqual({ notifyDesktop: false, playSound: false });
    }

    // Strict privacy payload never contains plaintext or sender identity in either language
    setAppLocale('zh-CN');
    const zhPayload = buildPrivacyNotificationPayload();
    expect(zhPayload.title).toBe('CipherChat');
    expect(zhPayload.body).toContain('加密消息');
    expect(zhPayload.body).not.toContain('Alice');

    setAppLocale('en-US');
    const enPayload = buildPrivacyNotificationPayload();
    expect(enPayload.title).toBe('CipherChat');
    expect(enPayload.body.toLowerCase()).toContain('encrypted');
    expect(enPayload.body).not.toContain('Alice');

    setAppLocale('zh-CN');
  });
});
