import { getChatLocalDB, type ChatLocalDatabase } from '@/db/index';
import { computeLocalBurnAt } from '@/composables/useBurnTimer';
import type { LocalMessage, MessageStatus } from '@/types/message';

export interface MessageSearchOptions {
  peerId?: number;
  limit?: number;
  nowMs?: number;
}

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
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  }

  async updateStatus(id: string, status: MessageStatus, serverMsgId?: string): Promise<void> {
    const patch: Partial<LocalMessage> = { status };
    if (serverMsgId) {
      patch.serverMsgId = serverMsgId;
    }
    await this.db.messages.update(id, patch);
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
  async purgeExpiredBurnMessages(nowMs = Date.now()): Promise<LocalMessage[]> {
    if (!Number.isFinite(nowMs) || nowMs <= 0) {
      return [];
    }
    const candidates = await this.db.messages
      .where('burnAt')
      .between(1, nowMs, true, true)
      .toArray();
    const expired = candidates.filter(
      (m) =>
        m.burnTtlSeconds > 0 &&
        typeof m.burnAt === 'number' &&
        Number.isFinite(m.burnAt) &&
        m.burnAt > 0 &&
        m.burnAt <= nowMs
    );
    if (expired.length === 0) {
      return [];
    }
    const ids = expired.map((m) => m.id);
    await this.db.messages.bulkDelete(ids);
    return expired;
  }

  /**
   * Marks a message revoked and physically clears its plaintext content from local IndexedDB.
   */
  async markRevoked(id: string): Promise<LocalMessage | undefined> {
    const existing = await this.db.messages.get(id);
    if (!existing) return undefined;

    const revoked: LocalMessage = {
      ...existing,
      status: 'revoked',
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
          msg.contentType === 'edit'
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
   * preserving `burnTtlSeconds`, `burnAt`, and verifying ownership when `expectedSenderId` is provided.
   */
  async editMessageText(
    id: string,
    newText: string,
    editedAt = Date.now(),
    expectedSenderId?: number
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
}

export function getMessageDAO(userId?: number | null): MessageDAO {
  return new MessageDAO(getChatLocalDB(userId));
}
