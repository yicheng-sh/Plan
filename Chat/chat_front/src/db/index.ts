import Dexie, { type Table } from 'dexie';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';
import type { IdentityStoreRecord, SignalSessionRecord } from '@/types/crypto';

export class ChatLocalDatabase extends Dexie {
  conversations!: Table<LocalConversation, number>;
  messages!: Table<LocalMessage, string>;
  identity!: Table<IdentityStoreRecord, string>;
  signal_sessions!: Table<SignalSessionRecord, string>;

  constructor(dbName: string) {
    super(dbName);
    this.version(1).stores({
      conversations: 'peerId, lastMsgAt, pinned'
    });
    this.version(2).stores({
      conversations: 'peerId, lastMsgAt, pinned',
      messages: 'id, serverMsgId, peerId, createdAt, burnAt, [peerId+createdAt]'
    });
    this.version(3).stores({
      conversations: 'peerId, lastMsgAt, pinned',
      messages: 'id, serverMsgId, peerId, createdAt, burnAt, [peerId+createdAt]',
      identity: 'key',
      signal_sessions: 'address'
    });
    this.version(4).stores({
      conversations: 'peerId, lastMsgAt, pinned, pinnedMessageId',
      messages: 'id, serverMsgId, peerId, createdAt, burnAt, [peerId+createdAt]',
      identity: 'key',
      signal_sessions: 'address'
    });
  }
}

const dbCache = new Map<string, ChatLocalDatabase>();

export function getLocalDbName(userId?: number | null): string {
  return userId ? `CipherChatLocalDB_u${userId}` : 'CipherChatLocalDB';
}

export function getChatLocalDB(userId?: number | null): ChatLocalDatabase {
  const name = getLocalDbName(userId);
  let instance = dbCache.get(name);
  if (!instance) {
    instance = new ChatLocalDatabase(name);
    dbCache.set(name, instance);
  }
  return instance;
}

export async function deleteChatLocalDB(userId?: number | null): Promise<void> {
  const name = getLocalDbName(userId);
  const existing = dbCache.get(name);
  if (existing) {
    existing.close();
    dbCache.delete(name);
  }
  await Dexie.delete(name);
}
