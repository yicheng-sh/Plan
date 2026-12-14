import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import { ConversationDAO, sortConversations } from '@/db/conversationDao';
import {
  CONTACT_STATUS_NORMAL,
  type ContactItem,
  type LocalConversation
} from '@/types/contact';

function makeContact(peerId: number, username: string, nickname: string): ContactItem {
  return {
    peer_id: peerId,
    username,
    nickname,
    avatar_url: '',
    bio: '',
    status: CONTACT_STATUS_NORMAL,
    created_at: new Date().toISOString()
  };
}

describe('Module 2: sortConversations', () => {
  it('places pinned conversations first and sorts by lastMsgAt descending', () => {
    const items: LocalConversation[] = [
      {
        peerId: 1,
        peerUsername: 'u1',
        peerNickname: 'Older Unpinned',
        peerAvatar: '',
        lastMsgPreview: 'hi',
        lastMsgAt: 1000,
        unreadCount: 0,
        pinned: false,
        muted: false,
        burnTtlSeconds: 0
      },
      {
        peerId: 2,
        peerUsername: 'u2',
        peerNickname: 'Newer Unpinned',
        peerAvatar: '',
        lastMsgPreview: 'hey',
        lastMsgAt: 5000,
        unreadCount: 3,
        pinned: false,
        muted: false,
        burnTtlSeconds: 0
      },
      {
        peerId: 3,
        peerUsername: 'u3',
        peerNickname: 'Older Pinned',
        peerAvatar: '',
        lastMsgPreview: 'pinned old',
        lastMsgAt: 500,
        unreadCount: 1,
        pinned: true,
        muted: false,
        burnTtlSeconds: 0
      },
      {
        peerId: 4,
        peerUsername: 'u4',
        peerNickname: 'Newer Pinned',
        peerAvatar: '',
        lastMsgPreview: 'pinned new',
        lastMsgAt: 2000,
        unreadCount: 0,
        pinned: true,
        muted: true,
        burnTtlSeconds: 0
      }
    ];

    const sorted = sortConversations(items);
    expect(sorted.map((c) => c.peerId)).toEqual([4, 3, 2, 1]);
  });
});

describe('Module 2: Dexie ConversationDAO persistence', () => {
  let db: ChatLocalDatabase;
  let dao: ConversationDAO;
  let dbName: string;

  beforeEach(() => {
    dbName = `TestChatDB_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    db = new ChatLocalDatabase(dbName);
    dao = new ConversationDAO(db);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('persists pin, mute, unread count, preserves flags on profile sync, and deletes locally', async () => {
    await dao.upsertFromContact(makeContact(10, 'alice', 'Alice'), true);
    await dao.upsertFromContact(makeContact(20, 'bob', 'Bob'), true);

    await dao.setPinned(10, true);
    await dao.setMuted(10, true);
    await dao.setUnreadCount(20, 5);

    // Syncing updated peer profile must preserve local pinned/muted/unread flags
    await dao.syncExistingPeerProfiles([
      makeContact(10, 'alice', 'Alice Renamed'),
      makeContact(30, 'carol', 'Carol Should Not Auto Create')
    ]);

    const list = await dao.listSorted();
    expect(list).toHaveLength(2);
    expect(list[0].peerId).toBe(10);
    expect(list[0].peerNickname).toBe('Alice Renamed');
    expect(list[0].pinned).toBe(true);
    expect(list[0].muted).toBe(true);
    expect(list[1].peerId).toBe(20);
    expect(list[1].unreadCount).toBe(5);

    // Toggle pin & mute
    expect(await dao.togglePin(10)).toBe(false);
    expect(await dao.toggleMute(10)).toBe(false);

    // Delete local conversation removes only target record
    await dao.deleteLocal(10);
    const remaining = await dao.listSorted();
    expect(remaining.map((c) => c.peerId)).toEqual([20]);
  });
});
