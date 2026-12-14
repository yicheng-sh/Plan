import { getChatLocalDB } from '@/db/index';
import { formatFileSize } from '@/crypto/mediaCrypto';
import { revokeAllMediaObjectUrls } from '@/utils/mediaUrlRegistry';

export interface LocalStorageSummary {
  estimatedBytes: number;
  estimatedLabel: string;
  messageCount: number;
  conversationCount: number;
}

/**
 * Estimates local IndexedDB usage combining StorageManager API with Dexie table counts.
 */
export async function inspectLocalStorageUsage(userId?: number | null): Promise<LocalStorageSummary> {
  const db = getChatLocalDB(userId);
  const [messageCount, conversationCount] = await Promise.all([
    db.messages.count(),
    db.conversations.count()
  ]);

  let estimatedBytes = 0;
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      estimatedBytes = est.usage ?? 0;
    } catch {
      estimatedBytes = 0;
    }
  }

  if (estimatedBytes === 0 && (messageCount > 0 || conversationCount > 0)) {
    const [msgs, convs] = await Promise.all([db.messages.toArray(), db.conversations.toArray()]);
    const raw = JSON.stringify({ msgs, convs });
    estimatedBytes = new TextEncoder().encode(raw).byteLength;
  }

  return {
    estimatedBytes,
    estimatedLabel: formatFileSize(estimatedBytes),
    messageCount,
    conversationCount
  };
}

/**
 * Clears all local messages, conversations, and cached media ObjectURLs while preserving
 * E2EE identity keys and Signal sessions so encrypted messaging continues uninterrupted.
 */
export async function clearLocalMessagesAndMediaCache(userId?: number | null): Promise<void> {
  revokeAllMediaObjectUrls();
  const db = getChatLocalDB(userId);
  await db.transaction('rw', db.messages, db.conversations, async () => {
    await db.messages.clear();
    await db.conversations.clear();
  });
}
