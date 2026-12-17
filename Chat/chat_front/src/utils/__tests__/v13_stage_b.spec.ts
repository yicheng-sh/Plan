import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import { ConversationDAO } from '@/db/conversationDao';
import { MessageDAO } from '@/db/messageDao';
import { extractUrlHostname, tokenizeMessageText } from '@/utils/messageFormatter';
import {
  HISTORY_BACKUP_FORMAT,
  exportEncryptedHistoryBackup,
  formatHistoryBackupFilename,
  importEncryptedHistoryBackup
} from '@/crypto/historyBackup';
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
    createdAt
  };
}

describe('V1.3 Stage B: safe lexical renderer, encrypted history backup & Saved Messages', () => {
  let db: ChatLocalDatabase;
  let messageDao: MessageDAO;
  let conversationDao: ConversationDAO;

  beforeEach(() => {
    db = new ChatLocalDatabase(`v13_stage_b_test_${Date.now()}_${Math.random()}`);
    messageDao = new MessageDAO(db);
    conversationDao = new ConversationDAO(db);
  });

  afterEach(async () => {
    await db.delete();
  });

  describe('tokenizeMessageText & XSS / dangerous URI protection', () => {
    it('parses fenced code blocks, inline code, and http(s) links with trailing punctuation stripped', () => {
      const input = [
        '请看文档（https://example.com/docs/v1.3）。',
        '也可以参考 https://en.wikipedia.org/wiki/Signal_(software) 和 `npm run test:unit`。',
        '```ts',
        'const safe = true;',
        '```'
      ].join('\n');

      const tokens = tokenizeMessageText(input);
      const links = tokens.filter((t) => t.type === 'link');
      const inlineCodes = tokens.filter((t) => t.type === 'inline_code');
      const codeBlocks = tokens.filter((t) => t.type === 'code_block');

      expect(links).toHaveLength(2);
      expect(links[0]).toEqual({
        type: 'link',
        url: 'https://example.com/docs/v1.3',
        display: 'https://example.com/docs/v1.3'
      });
      expect(links[1]).toEqual({
        type: 'link',
        url: 'https://en.wikipedia.org/wiki/Signal_(software)',
        display: 'https://en.wikipedia.org/wiki/Signal_(software)'
      });
      expect(inlineCodes).toEqual([{ type: 'inline_code', code: 'npm run test:unit' }]);
      expect(codeBlocks).toEqual([{ type: 'code_block', lang: 'ts', code: 'const safe = true;' }]);
      expect(extractUrlHostname('https://example.com:8443/path')).toBe('example.com:8443');
    });

    it('strictly rejects javascript:, data:, vbscript:, and raw HTML XSS payloads as inert text', () => {
      const dangerous =
        'Try javascript:alert(1) or data:text/html,<script>alert(1)</script> or vbscript:msgbox(1) and <img src=x onerror=alert(1)>';
      const tokens = tokenizeMessageText(dangerous);

      expect(tokens.some((t) => t.type === 'link')).toBe(false);
      expect(tokens).toEqual([{ type: 'text', text: dangerous }]);
    });
  });

  describe('exportEncryptedHistoryBackup & importEncryptedHistoryBackup', () => {
    it('roundtrips encrypted history, excludes expired burn & private keys, deduplicates idempotently, and rejects wrong passphrase/tamper/wrong userId', async () => {
      const nowMs = 1_760_000_000_000;
      const userId = 10;

      // Seed a private identity record that must NEVER appear in history backup
      await db.identity.put({ key: 'identityKeyPair', value: 'TOP_SECRET_PRIVATE_KEY_MATERIAL' });

      await conversationDao.upsertFromContact({
        peer_id: 20,
        username: 'bob',
        nickname: 'Bob',
        avatar_url: '',
        bio: '',
        status: 1,
        created_at: new Date(nowMs).toISOString()
      });

      await messageDao.put(
        makeLocalMessage({
          id: 'hist_normal_1',
          peerId: 20,
          senderId: userId,
          createdAt: nowMs - 5000
        })
      );
      await messageDao.put(
        makeLocalMessage({
          id: 'hist_expired_burn',
          peerId: 20,
          senderId: userId,
          burnTtlSeconds: 5,
          burnAt: nowMs - 1000,
          createdAt: nowMs - 6000
        })
      );
      await messageDao.put(
        makeLocalMessage({
          id: 'hist_view_once_consumed',
          peerId: 20,
          senderId: 20,
          direction: 'in',
          contentType: 'image',
          isViewOnce: true,
          viewOnceConsumed: true,
          plaintextPayload: {
            v: 1,
            type: 'image',
            text: '',
            reply_to: null,
            burn_ttl: 0,
            view_once: true,
            media: {
              object_key: 'should-be-redacted',
              file_key_b64: 'secret-file-key',
              iv_b64: 'iv',
              sha256: 'abc',
              mime: 'image/png',
              name: 'secret.png',
              size: 123
            }
          },
          createdAt: nowMs - 4000
        })
      );

      // Use lower PBKDF2 iterations in unit test for fast deterministic execution while testing real WebCrypto PBKDF2 + AES-GCM
      const exported = await exportEncryptedHistoryBackup(db, userId, 'CorrectHorse99!', {
        iterations: 5000,
        nowMs
      });

      expect(exported.backup.format).toBe(HISTORY_BACKUP_FORMAT);
      expect(exported.backup.v).toBe(1);
      expect(exported.backup.cipher).toBe('AES-256-GCM');
      expect(exported.exportedMessages).toBe(2);
      expect(exported.excludedMessages).toBe(1);
      expect(JSON.stringify(exported.backup)).not.toContain('TOP_SECRET_PRIVATE_KEY_MATERIAL');
      expect(JSON.stringify(exported.backup)).not.toContain('msg-hist_normal_1');
      expect(formatHistoryBackupFilename(new Date(2026, 11, 18, 9, 5))).toBe(
        'cipherchat-history-backup-20261218-0905.json'
      );

      // Wrong passphrase fails cleanly
      await expect(
        importEncryptedHistoryBackup(db, userId, exported.backup, 'WrongPass99!', { nowMs })
      ).rejects.toThrow();

      // Tampered ciphertext fails AES-GCM tag verification
      const tampered = {
        ...exported.backup,
        ciphertext_b64:
          (exported.backup.ciphertext_b64[0] === 'A' ? 'B' : 'A') +
          exported.backup.ciphertext_b64.slice(1)
      };
      await expect(
        importEncryptedHistoryBackup(db, userId, tampered, 'CorrectHorse99!', { nowMs })
      ).rejects.toThrow();

      // Cross-account import rejected
      await expect(
        importEncryptedHistoryBackup(db, 999, exported.backup, 'CorrectHorse99!', { nowMs })
      ).rejects.toThrow();

      // Wipe conversations & messages, then restore cleanly
      await db.messages.clear();
      await db.conversations.clear();

      const firstImport = await importEncryptedHistoryBackup(db, userId, exported.backup, 'CorrectHorse99!', {
        nowMs
      });
      expect(firstImport.restoredMessages).toBe(2);
      expect(firstImport.skippedMessages).toBe(0);
      expect(firstImport.restoredConversations).toBe(1);

      const restoredNormal = await messageDao.getById('hist_normal_1');
      expect(restoredNormal?.plaintextPayload.text).toBe('msg-hist_normal_1');
      expect(await messageDao.getById('hist_expired_burn')).toBeUndefined();

      const restoredConsumed = await messageDao.getById('hist_view_once_consumed');
      expect(restoredConsumed?.plaintextPayload.media).toBeUndefined();

      // Re-importing the same backup is 100% idempotent
      const secondImport = await importEncryptedHistoryBackup(db, userId, exported.backup, 'CorrectHorse99!', {
        nowMs
      });
      expect(secondImport.restoredMessages).toBe(0);
      expect(secondImport.skippedMessages).toBe(2);
    });
  });

  describe('Saved Messages (peerId === currentUserId) local storage & search', () => {
    it('stores personal text notes & captioned photos locally and finds them via zero-knowledge search', async () => {
      const myUserId = 88;
      await conversationDao.upsertFromContact({
        peer_id: myUserId,
        username: 'me_user',
        nickname: 'My Self',
        avatar_url: '',
        bio: '',
        status: 1,
        created_at: new Date().toISOString()
      });

      await messageDao.put(
        makeLocalMessage({
          id: 'saved_note_1',
          peerId: myUserId,
          senderId: myUserId,
          plaintextPayload: {
            v: 1,
            type: 'text',
            text: '重要备忘：部署前检查 PBKDF2 迭代次数',
            reply_to: null,
            burn_ttl: 0,
            view_once: false
          }
        })
      );

      await messageDao.put(
        makeLocalMessage({
          id: 'saved_photo_1',
          peerId: myUserId,
          senderId: myUserId,
          contentType: 'image',
          plaintextPayload: {
            v: 1,
            type: 'image',
            text: '架构白板照片配文',
            reply_to: null,
            burn_ttl: 0,
            view_once: false,
            media: {
              object_key: 'saved-img.enc',
              file_key_b64: 'k',
              iv_b64: 'i',
              sha256: 's',
              mime: 'image/jpeg',
              name: 'whiteboard.jpg',
              size: 4096
            }
          }
        })
      );

      const list = await messageDao.listByPeer(myUserId);
      expect(list).toHaveLength(2);

      const textHits = await messageDao.searchMessages('PBKDF2', { peerId: myUserId });
      expect(textHits.map((m) => m.id)).toEqual(['saved_note_1']);

      const captionHits = await messageDao.searchMessages('架构白板', { peerId: myUserId });
      expect(captionHits.map((m) => m.id)).toEqual(['saved_photo_1']);
    });
  });
});
