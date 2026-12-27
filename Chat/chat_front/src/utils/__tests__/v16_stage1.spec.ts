import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase, closeAllLocalDBs } from '@/db/index';
import { ConversationDAO } from '@/db/conversationDao';
import { MessageDAO } from '@/db/messageDao';
import {
  exportEncryptedHistoryBackup,
  importEncryptedHistoryBackup
} from '@/crypto/historyBackup';
import {
  getContactRemark,
  resolvePeerDisplayName,
  setContactRemark
} from '@/utils/contactRemark';
import {
  FONT_SCALE_STORAGE_KEY,
  initFontScale,
  useFontScale
} from '@/composables/useFontScale';
import {
  hasMediaObjectUrl,
  registerMediaObjectUrl,
  revokeAllMediaObjectUrls,
  revokeMediaObjectUrl
} from '@/utils/mediaUrlRegistry';
import { CONTACT_STATUS_NORMAL, type ContactItem } from '@/types/contact';
import type { LocalMessage } from '@/types/message';

function makeContact(peerId = 202): ContactItem {
  return {
    peer_id: peerId,
    username: 'elena_sec',
    nickname: 'Elena Vance',
    avatar_url: '',
    bio: '',
    status: CONTACT_STATUS_NORMAL,
    created_at: new Date().toISOString()
  };
}

function makeMsg(id: string, peerId = 202, createdAt = Date.now()): LocalMessage {
  return {
    id,
    serverMsgId: `srv_${id}`,
    peerId,
    senderId: 101,
    direction: 'out',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: `Secret message ${id}`,
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: 'read',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    createdAt
  };
}

describe('V1.6 Stage 1: Remarks, Manual Unread, Clear Single Chat, & Font Scale', () => {
  let db: ChatLocalDatabase;

  beforeEach(() => {
    localStorage.clear();
    db = new ChatLocalDatabase(`V16Stage1_${Date.now()}_${Math.random().toString(16).slice(2)}`);
  });

  afterEach(async () => {
    revokeAllMediaObjectUrls();
    localStorage.clear();
    db.close();
    await db.delete();
    closeAllLocalDBs();
  });

  it('Test 1: clears single conversation history & media cache while preserving conversation shell and Signal sessions', async () => {
    const convDAO = new ConversationDAO(db);
    const msgDAO = new MessageDAO(db);

    await convDAO.upsertFromContact(makeContact(202), true);
    await convDAO.setPinnedMessage(202, 'm1', 'Pinned preview');
    await msgDAO.put(makeMsg('m1', 202, 1000));
    await msgDAO.put(makeMsg('m2', 202, 2000));
    await db.signal_sessions.put({ address: '202.1', record: '{"ratchet":"alive"}' });
    registerMediaObjectUrl('m1', 'blob:http://localhost/photo1');

    const ids = await msgDAO.listIdsByPeer(202);
    for (const id of ids) revokeMediaObjectUrl(id);
    await msgDAO.deleteAllForPeer(202);
    await convDAO.clearHistory(202);

    expect(await msgDAO.listByPeer(202)).toHaveLength(0);
    expect(hasMediaObjectUrl('m1')).toBe(false);

    const convAfter = await convDAO.getByPeerId(202);
    expect(convAfter).toBeDefined();
    expect(convAfter?.lastMsgPreview).toBe('');
    expect(convAfter?.pinnedMessageId).toBeNull();
    expect(convAfter?.unreadCount).toBe(0);

    // Signal ratchet session remains intact
    const ratchetAfter = await db.signal_sessions.get('202.1');
    expect(ratchetAfter?.record).toContain('alive');
  });

  it('Test 2: persists zero-knowledge contact remark locally and round-trips through encrypted history backup', async () => {
    const convDAO = new ConversationDAO(db);
    await convDAO.upsertFromContact(makeContact(202), true);

    const clean = setContactRemark(101, 202, '  首席安全官 Elena  ');
    expect(clean).toBe('首席安全官 Elena');
    await convDAO.setRemark(202, clean);

    expect(getContactRemark(101, 202)).toBe('首席安全官 Elena');
    expect(
      resolvePeerDisplayName({
        remark: clean,
        nickname: 'Elena Vance',
        username: 'elena_sec'
      })
    ).toBe('首席安全官 Elena');

    // Export encrypted backup -> wipe local remark & DB -> import into fresh DB
    const exported = await exportEncryptedHistoryBackup(db, 101, 'BackupPass!2026');
    expect(JSON.stringify(exported.backup)).not.toContain('首席安全官');

    localStorage.clear();
    const freshDb = new ChatLocalDatabase(`V16Stage1Restore_${Date.now()}`);
    try {
      await importEncryptedHistoryBackup(freshDb, 101, exported.backup, 'BackupPass!2026');
      const restoredConv = await freshDb.conversations.get(202);
      expect(restoredConv?.remark).toBe('首席安全官 Elena');
      expect(getContactRemark(101, 202)).toBe('首席安全官 Elena');
    } finally {
      freshDb.close();
      await freshDb.delete();
    }
  });

  it('Test 3: toggles manualUnread flag and clears manualUnread automatically when unreadCount resets to 0', async () => {
    const convDAO = new ConversationDAO(db);
    await convDAO.upsertFromContact(makeContact(202), true);

    await convDAO.setManualUnread(202, true);
    expect((await convDAO.getByPeerId(202))?.manualUnread).toBe(true);

    // Opening conversation calls setUnreadCount(202, 0) -> resets manualUnread to false
    await convDAO.setUnreadCount(202, 0);
    const afterOpen = await convDAO.getByPeerId(202);
    expect(afterOpen?.unreadCount).toBe(0);
    expect(afterOpen?.manualUnread).toBe(false);
  });

  it('Test 4: useFontScale persists sm / md / lg scale and updates html[data-font-scale]', () => {
    initFontScale();
    expect(document.documentElement.getAttribute('data-font-scale')).toBe('md');

    const { fontScale, setFontScale } = useFontScale();
    setFontScale('lg');
    expect(fontScale.value).toBe('lg');
    expect(localStorage.getItem(FONT_SCALE_STORAGE_KEY)).toBe('lg');
    expect(document.documentElement.getAttribute('data-font-scale')).toBe('lg');

    setFontScale('sm');
    expect(document.documentElement.getAttribute('data-font-scale')).toBe('sm');
  });
});
