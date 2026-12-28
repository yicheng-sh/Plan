import Dexie, { type Table } from 'dexie';
import { getServerUrl } from '@/config';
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
    this.version(5).stores({
      conversations: 'peerId, lastMsgAt, pinned, pinnedMessageId',
      messages: 'id, serverMsgId, peerId, status, createdAt, burnAt, [peerId+createdAt]',
      identity: 'key',
      signal_sessions: 'address'
    });
  }
}

const dbCache = new Map<string, ChatLocalDatabase>();

/**
 * Computes a deterministic 8-char hex FNV-1a scope hash for a normalized Server URL
 * so IndexedDB keys & messages never collide across different backend environments.
 */
export function hashServerUrlScope(serverUrl: string): string {
  const normalized = serverUrl.trim().toLowerCase().replace(/\/+$/, '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function getLocalDbName(userId?: number | null, serverUrlOverride?: string): string {
  const scope = hashServerUrlScope(serverUrlOverride ?? getServerUrl());
  return userId ? `CipherChatLocalDB_u${userId}_${scope}` : `CipherChatLocalDB_${scope}`;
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

export function closeAllLocalDBs(): void {
  for (const instance of dbCache.values()) {
    try {
      instance.close();
    } catch {
      // Ignore close errors during environment switch
    }
  }
  dbCache.clear();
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
