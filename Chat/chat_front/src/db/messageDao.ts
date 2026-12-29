import Dexie from 'dexie';
import { getChatLocalDB, type ChatLocalDatabase } from '@/db/index';
import { computeLocalBurnAt } from '@/composables/useBurnTimer';
import type {
  LocalMessage,
  MessageCryptoProof,
  MessageStatus,
  PendingEncryptedEnvelope
} from '@/types/message';

export interface MessageSearchOptions {
  peerId?: number;
  limit?: number;
  nowMs?: number;
}

export interface MessagePageResult {
  messages: LocalMessage[];
  hasMore: boolean;
}

export type SharedMediaCategory = 'image' | 'video' | 'file' | 'audio';

export class MessageDAO {
  private readonly db: ChatLocalDatabase;

  constructor(db: ChatLocalDatabase) {
    this.db = db;
  }

  async put(message: LocalMessage): Promise<void> {
    await this.db.messages.put(message);
  }

  async getById(id: string): Promise<LocalMessage | undefined> {
    return this.db.messages.get(id);
  }

  async listByPeer(peerId: number): Promise<LocalMessage[]> {
    const rows = await this.db.messages.where('peerId').equals(peerId).toArray();
    return rows.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  async listIdsByPeer(peerId: number): Promise<string[]> {
    const keys = await this.db.messages.where('peerId').equals(peerId).primaryKeys();
    return keys.map((k) => String(k));
  }

  /**
   * Returns the latest `limit` messages for a conversation ordered chronologically (ASC)
   * using the `[peerId+createdAt]` compound index cursor instead of loading all history into RAM.
   */
  async listByPeerLatest(peerId: number, limit = 50): Promise<MessagePageResult> {
    const safeLimit = Math.max(1, limit);
    const rows = await this.db.messages
      .where('[peerId+createdAt]')
      .between([peerId, Dexie.minKey], [peerId, Dexie.maxKey], true, true)
      .reverse()
      .limit(safeLimit + 1)
      .toArray();
    const hasMore = rows.length > safeLimit;
    const page = hasMore ? rows.slice(0, safeLimit) : rows;
    page.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    return { messages: page, hasMore };
  }

  /**
   * Paginates older messages <= `beforeCreatedAt` (excluding already loaded IDs)
   * using the `[peerId+createdAt]` compound index cursor.
   */
  async listByPeerBefore(
    peerId: number,
    beforeCreatedAt: number,
    limit = 50,
    excludeIds?: ReadonlySet<string>
  ): Promise<MessagePageResult> {
    const safeLimit = Math.max(1, limit);
    let query = this.db.messages
      .where('[peerId+createdAt]')
      .between([peerId, Dexie.minKey], [peerId, beforeCreatedAt], true, true)
      .reverse();
    if (excludeIds && excludeIds.size > 0) {
      query = query.filter((m) => !excludeIds.has(m.id));
    }
    const rows = await query.limit(safeLimit + 1).toArray();
    const hasMore = rows.length > safeLimit;
    const page = hasMore ? rows.slice(0, safeLimit) : rows;
    page.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    return { messages: page, hasMore };
  }

  /**
   * Loads a contiguous tail window that guarantees `targetMsgId` is included (plus a small older buffer)
   * using indexed lookups and the `[peerId+createdAt]` compound index.
   */
  async listByPeerIncludingMessage(
    peerId: number,
    targetMsgId: string,
    minWindow = 50
  ): Promise<MessagePageResult & { found: boolean }> {
    const safeMinWindow = Math.max(1, minWindow);
    let target = await this.db.messages.get(targetMsgId);
    if (!target || target.peerId !== peerId) {
      const byServer = await this.db.messages.where('serverMsgId').equals(targetMsgId).first();
      target = byServer && byServer.peerId === peerId ? byServer : undefined;
    }
    if (!target) {
      const latest = await this.listByPeerLatest(peerId, safeMinWindow);
      return { ...latest, found: false };
    }

    // Grab all messages from target.createdAt to latest, plus up to 10 older buffer messages
    const fromTarget = await this.db.messages
      .where('[peerId+createdAt]')
      .between([peerId, target.createdAt], [peerId, Dexie.maxKey], true, true)
      .toArray();
    const seen = new Set(fromTarget.map((m) => m.id));
    const olderBufferNeeded = Math.max(10, safeMinWindow - fromTarget.length);
    const olderRaw = await this.db.messages
      .where('[peerId+createdAt]')
      .between([peerId, Dexie.minKey], [peerId, target.createdAt], true, true)
      .reverse()
      .filter((m) => !seen.has(m.id))
      .limit(olderBufferNeeded + 1)
      .toArray();

    const hasMore = olderRaw.length > olderBufferNeeded;
    const olderSlice = hasMore ? olderRaw.slice(0, olderBufferNeeded) : olderRaw;
    const combined = [...olderSlice, ...fromTarget];
    combined.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

    return {
      messages: combined,
      hasMore,
      found: true
    };
  }

  /**
   * Local zero-knowledge Shared Media query by category ('image' | 'file' | 'audio').
   * Strictly excludes revoked messages, expired burn messages, and consumed view-once images.
   */
  async listMediaByPeer(
    peerId: number,
    category: SharedMediaCategory,
    options?: { limit?: number; nowMs?: number }
  ): Promise<LocalMessage[]> {
    const limit = Math.max(1, options?.limit ?? 100);
    const nowMs = options?.nowMs ?? Date.now();
    const rows = await this.db.messages.where('peerId').equals(peerId).toArray();

    return rows
      .filter((msg) => {
        if (msg.contentType !== category) return false;
        if (!msg.plaintextPayload.media) return false;
        if (msg.status === 'revoked') return false;
        if (msg.isViewOnce && msg.viewOnceConsumed) return false;
        if (
          msg.burnTtlSeconds > 0 &&
          typeof msg.burnAt === 'number' &&
          Number.isFinite(msg.burnAt) &&
          msg.burnAt > 0 &&
          msg.burnAt <= nowMs
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  async updateStatus(id: string, status: MessageStatus, serverMsgId?: string): Promise<void> {
    const patch: Partial<LocalMessage> = { status };
    if (serverMsgId) {
      patch.serverMsgId = serverMsgId;
    }
    if (status === 'sent' || status === 'delivered' || status === 'read' || status === 'revoked') {
      patch.pendingEnvelope = null;
    }
    await this.db.messages.update(id, patch);
  }

  async savePendingEnvelope(
    id: string,
    pendingEnvelope: PendingEncryptedEnvelope,
    cryptoProof?: MessageCryptoProof
  ): Promise<void> {
    const patch: Partial<LocalMessage> = { pendingEnvelope };
    if (cryptoProof) {
      patch.cryptoProof = cryptoProof;
    }
    await this.db.messages.update(id, patch);
  }

  async markQueuedForRetry(
    id: string,
    pendingEnvelope?: PendingEncryptedEnvelope | null
  ): Promise<void> {
    const patch: Partial<LocalMessage> = { status: 'queued' };
    if (pendingEnvelope !== undefined) {
      patch.pendingEnvelope = pendingEnvelope;
    }
    await this.db.messages.update(id, patch);
  }

  async listQueuedOutgoing(): Promise<LocalMessage[]> {
    const rows = await this.db.messages.where('status').equals('queued').toArray();
    return rows
      .filter((m) => m.direction === 'out')
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  /**
   * Recovers outgoing messages stranded in transient `'sending'` status after a tab reload or crash
   * back into `'queued'` while strictly preserving `pendingEnvelope` so Double Ratchet never double-encrypts.
   */
  async recoverInterruptedSendingToQueued(): Promise<number> {
    const stranded = await this.db.messages.where('status').equals('sending').toArray();
    const outgoing = stranded.filter((m) => m.direction === 'out');
    if (outgoing.length === 0) return 0;
    await this.db.transaction('rw', this.db.messages, async () => {
      for (const msg of outgoing) {
        await this.db.messages.update(msg.id, { status: 'queued' });
      }
    });
    return outgoing.length;
  }

  /**
   * Cancels any queued or in-flight outgoing messages for a removed contact so auto-resend
   * never initiates a fresh X3DH handshake with a deleted peer.
   */
  async cancelPendingOutgoingForPeer(peerId: number): Promise<string[]> {
    const rows = await this.db.messages.where('peerId').equals(peerId).toArray();
    const pending = rows.filter(
      (m) => m.direction === 'out' && (m.status === 'queued' || m.status === 'sending')
    );
    if (pending.length === 0) return [];
    const cancelledIds: string[] = [];
    await this.db.transaction('rw', this.db.messages, async () => {
      for (const msg of pending) {
        await this.db.messages.update(msg.id, {
          status: 'failed',
          pendingEnvelope: null
        });
        cancelledIds.push(msg.id);
      }
    });
    return cancelledIds;
  }

  async updateCryptoProof(id: string, cryptoProof: MessageCryptoProof): Promise<void> {
    await this.db.messages.update(id, { cryptoProof });
  }

  async markOutgoingReadUpTo(
    peerId: number,
    upToMsgId: string,
    localNowMs = Date.now(),
    options?: { burnOnly?: boolean }
  ): Promise<string[]> {
    const list = await this.listByPeer(peerId);
    const target = list.find((m) => m.id === upToMsgId || m.serverMsgId === upToMsgId);
    const cutoffTs = target ? target.createdAt : Number.MAX_SAFE_INTEGER;
    const burnOnly = Boolean(options?.burnOnly);
    const updatedIds: string[] = [];

    await this.db.transaction('rw', this.db.messages, async () => {
      for (const msg of list) {
        if (msg.direction === 'out' && msg.createdAt <= cutoffTs) {
          if (burnOnly && msg.burnTtlSeconds <= 0) {
            continue;
          }
          const patch: Partial<LocalMessage> = {};
          let changed = false;

          if (msg.status === 'sending' || msg.status === 'sent' || msg.status === 'delivered') {
            patch.status = 'read';
            changed = true;
          }
          if (msg.burnTtlSeconds > 0 && msg.burnAt === null) {
            patch.burnAt = computeLocalBurnAt(msg.burnTtlSeconds, localNowMs);
            changed = true;
          }

          if (changed) {
            await this.db.messages.update(msg.id, patch);
            updatedIds.push(msg.id);
          }
        }
      }
    });
    return updatedIds;
  }

  /**
   * Arms burn countdown timers for incoming messages once the local user reads the conversation.
   * Strictly computes `burnAt` using the local device clock (`localNowMs`).
   */
  async armIncomingBurnTimers(peerId: number, localNowMs = Date.now()): Promise<string[]> {
    const list = await this.listByPeer(peerId);
    const armedIds: string[] = [];

    await this.db.transaction('rw', this.db.messages, async () => {
      for (const msg of list) {
        if (msg.direction === 'in' && msg.burnTtlSeconds > 0 && msg.burnAt === null) {
          const nextBurnAt = computeLocalBurnAt(msg.burnTtlSeconds, localNowMs);
          if (nextBurnAt !== null) {
            await this.db.messages.update(msg.id, {
              burnAt: nextBurnAt
            });
            armedIds.push(msg.id);
          }
        }
      }
    });
    return armedIds;
  }

  /**
   * Queries all burn-enabled messages whose burnAt is a valid positive timestamp <= nowMs
   * and physically deletes them from IndexedDB. Normal messages (burnTtlSeconds <= 0 or
   * burnAt === null / 0) are strictly immune and will never be deleted.
   */
  async findExpiredBurnMessages(nowMs = Date.now()): Promise<LocalMessage[]> {
    if (!Number.isFinite(nowMs) || nowMs <= 0) {
      return [];
    }
    const candidates = await this.db.messages
      .where('burnAt')
      .between(1, nowMs, true, true)
      .toArray();
    return candidates.filter(
      (m) =>
        m.burnTtlSeconds > 0 &&
        typeof m.burnAt === 'number' &&
        Number.isFinite(m.burnAt) &&
        m.burnAt > 0 &&
        m.burnAt <= nowMs
    );
  }

  async purgeExpiredBurnMessages(nowMs = Date.now()): Promise<LocalMessage[]> {
    const expired = await this.findExpiredBurnMessages(nowMs);
    if (expired.length === 0) {
      return [];
    }
    const ids = expired.map((m) => m.id);
    await this.db.messages.bulkDelete(ids);
    return expired;
  }

  /**
   * Marks a message revoked and physically clears its plaintext content & cryptoProof from local IndexedDB.
   * When expectedPeerId / expectedDirection are supplied, strictly enforces peer & direction ownership.
   */
  async markRevoked(
    id: string,
    options?: { expectedPeerId?: number; expectedDirection?: 'in' | 'out' }
  ): Promise<LocalMessage | undefined> {
    const existing = await this.db.messages.get(id);
    if (!existing) return undefined;
    if (options?.expectedPeerId !== undefined && existing.peerId !== options.expectedPeerId) {
      return undefined;
    }
    if (options?.expectedDirection !== undefined && existing.direction !== options.expectedDirection) {
      return undefined;
    }

    const revoked: LocalMessage = {
      ...existing,
      status: 'revoked',
      pendingEnvelope: null,
      cryptoProof: undefined,
      plaintextPayload: {
        v: 1,
        type: 'system',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      }
    };
    await this.db.messages.put(revoked);
    return revoked;
  }

  /**
   * Permanently destroys a view-once image's decryption key & object metadata in IndexedDB
   * after the recipient finishes viewing it, marking viewOnceConsumed = true.
   */
  async consumeViewOnceMedia(id: string): Promise<LocalMessage | undefined> {
    const existing = await this.db.messages.get(id);
    if (!existing) return undefined;

    const consumed: LocalMessage = {
      ...existing,
      viewOnceConsumed: true,
      pendingEnvelope: null,
      cryptoProof: undefined,
      plaintextPayload: {
        ...existing.plaintextPayload,
        media: undefined
      }
    };
    await this.db.messages.put(consumed);
    return consumed;
  }

  async deleteLocal(id: string): Promise<void> {
    await this.db.messages.delete(id);
  }

  async deleteLocalBatch(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.messages.bulkDelete(ids);
  }

  async deleteAllForPeer(peerId: number): Promise<void> {
    await this.db.messages.where('peerId').equals(peerId).delete();
  }

  /**
   * Local zero-knowledge full-text search executed exclusively inside client IndexedDB.
   * Excludes revoked messages, system/control rows, and already-expired burn messages.
   */
  async searchMessages(query: string, options?: MessageSearchOptions): Promise<LocalMessage[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];

    const limit = Math.max(1, options?.limit ?? 50);
    const nowMs = options?.nowMs ?? Date.now();

    const rows =
      options?.peerId !== undefined
        ? await this.db.messages.where('peerId').equals(options.peerId).toArray()
        : await this.db.messages.toArray();

    return rows
      .filter((msg) => {
        if (msg.status === 'revoked') return false;
        if (
          msg.contentType === 'system' ||
          msg.contentType === 'burn_timer_update' ||
          msg.contentType === 'edit' ||
          msg.contentType === 'reaction'
        ) {
          return false;
        }
        if (
          msg.burnTtlSeconds > 0 &&
          typeof msg.burnAt === 'number' &&
          Number.isFinite(msg.burnAt) &&
          msg.burnAt > 0 &&
          msg.burnAt <= nowMs
        ) {
          return false;
        }

        const textMatch = (msg.plaintextPayload.text || '').toLowerCase().includes(needle);
        const fileMatch = (msg.plaintextPayload.media?.name || '').toLowerCase().includes(needle);
        return textMatch || fileMatch;
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  /**
   * Updates a text message in place with edited text and `editedAt` timestamp while strictly
   * preserving `burnTtlSeconds`, `burnAt`, and verifying ownership when `expectedSenderId` / `expectedPeerId` are provided.
   */
  async editMessageText(
    id: string,
    newText: string,
    editedAt = Date.now(),
    expectedSenderId?: number,
    expectedPeerId?: number
  ): Promise<LocalMessage | undefined> {
    const trimmed = newText.trim();
    if (trimmed.length === 0 || trimmed.length > 4000) {
      return undefined;
    }

    const existing = await this.db.messages.get(id);
    if (!existing) return undefined;
    if (existing.contentType !== 'text' || existing.status === 'revoked') {
      return undefined;
    }
    if (expectedSenderId !== undefined && existing.senderId !== expectedSenderId) {
      return undefined;
    }
    if (expectedPeerId !== undefined && existing.peerId !== expectedPeerId) {
      return undefined;
    }

    const updated: LocalMessage = {
      ...existing,
      plaintextPayload: {
        ...existing.plaintextPayload,
        text: trimmed
      },
      editedAt
    };
    await this.db.messages.put(updated);
    return updated;
  }

  /**
   * Adds or removes a userId's emoji reaction on a non-revoked, non-system message.
   * Deduplicates user IDs, removes empty emoji keys, and preserves burn timers intact.
   */
  async applyMessageReaction(
    messageId: string,
    emoji: string,
    userId: number,
    action: 'add' | 'remove',
    expectedPeerId?: number
  ): Promise<LocalMessage | undefined> {
    const cleanEmoji = emoji.trim();
    if (!cleanEmoji || userId <= 0) return undefined;

    const existing = await this.db.messages.get(messageId);
    if (!existing) return undefined;
    if (expectedPeerId !== undefined && existing.peerId !== expectedPeerId) {
      return undefined;
    }
    if (
      existing.status === 'revoked' ||
      existing.contentType === 'system' ||
      existing.contentType === 'burn_timer_update' ||
      existing.contentType === 'edit' ||
      existing.contentType === 'reaction'
    ) {
      return undefined;
    }

    const nextReactions: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(existing.reactions ?? {})) {
      if (Array.isArray(v) && v.length > 0) {
        nextReactions[k] = [...v];
      }
    }

    const currentUsers = nextReactions[cleanEmoji] ?? [];
    if (action === 'add') {
      if (!currentUsers.includes(userId)) {
        nextReactions[cleanEmoji] = [...currentUsers, userId];
      }
    } else {
      const filtered = currentUsers.filter((uid) => uid !== userId);
      if (filtered.length > 0) {
        nextReactions[cleanEmoji] = filtered;
      } else {
        delete nextReactions[cleanEmoji];
      }
    }

    const updated: LocalMessage = {
      ...existing,
      reactions: Object.keys(nextReactions).length > 0 ? nextReactions : undefined
    };
    await this.db.messages.put(updated);
    return updated;
  }
}

export function getMessageDAO(userId?: number | null): MessageDAO {
  return new MessageDAO(getChatLocalDB(userId));
}
