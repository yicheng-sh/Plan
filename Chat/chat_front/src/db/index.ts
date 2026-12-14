import Dexie, { type Table } from 'dexie';
import type { LocalConversation } from '@/types/contact';

export class ChatLocalDatabase extends Dexie {
  conversations!: Table<LocalConversation, number>;

  constructor(dbName: string) {
    super(dbName);
    this.version(1).stores({
      conversations: 'peerId, lastMsgAt, pinned'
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
