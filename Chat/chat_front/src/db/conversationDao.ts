import { getChatLocalDB, type ChatLocalDatabase } from '@/db/index';
import type { ContactItem, LocalConversation } from '@/types/contact';

/**
 * Sort conversations: pinned first, then newest lastMsgAt descending, tie-break by peerId ascending.
 */
export function sortConversations(list: LocalConversation[]): LocalConversation[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    if (b.lastMsgAt !== a.lastMsgAt) {
      return b.lastMsgAt - a.lastMsgAt;
    }
    return a.peerId - b.peerId;
  });
}

export class ConversationDAO {
  private readonly db: ChatLocalDatabase;

  constructor(db: ChatLocalDatabase) {
    this.db = db;
  }

  async listSorted(): Promise<LocalConversation[]> {
    const all = await this.db.conversations.toArray();
    return sortConversations(all);
  }

  async getByPeerId(peerId: number): Promise<LocalConversation | undefined> {
    return this.db.conversations.get(peerId);
  }

  /**
   * Creates a conversation if absent, or refreshes peer profile metadata while preserving
   * local flags (pinned, muted, unreadCount, lastMsgPreview, lastMsgAt, burnTtlSeconds).
   */
  async upsertFromContact(contact: ContactItem, touchTimestamp = false): Promise<LocalConversation> {
    const existing = await this.db.conversations.get(contact.peer_id);
    const now = Date.now();
    if (existing) {
      const updated: LocalConversation = {
        ...existing,
        peerUsername: contact.username,
        peerNickname: contact.nickname,
        peerAvatar: contact.avatar_url,
        lastMsgAt: touchTimestamp ? Math.max(existing.lastMsgAt, now) : existing.lastMsgAt
      };
      await this.db.conversations.put(updated);
      return updated;
    }

    const created: LocalConversation = {
      peerId: contact.peer_id,
      peerUsername: contact.username,
      peerNickname: contact.nickname,
      peerAvatar: contact.avatar_url,
      lastMsgPreview: '',
      lastMsgAt: touchTimestamp ? now : Date.parse(contact.created_at) || now,
      unreadCount: 0,
      pinned: false,
      muted: false,
      burnTtlSeconds: 0
    };
    await this.db.conversations.put(created);
    return created;
  }

  /**
   * Syncs peer profile info for already existing local conversations (does not recreate deleted ones).
   */
  async syncExistingPeerProfiles(contacts: ContactItem[]): Promise<void> {
    if (contacts.length === 0) return;
    await this.db.transaction('rw', this.db.conversations, async () => {
      for (const c of contacts) {
        const existing = await this.db.conversations.get(c.peer_id);
        if (existing) {
          await this.db.conversations.update(c.peer_id, {
            peerUsername: c.username,
            peerNickname: c.nickname,
            peerAvatar: c.avatar_url
          });
        }
      }
    });
  }

  async setPinned(peerId: number, pinned: boolean): Promise<void> {
    await this.db.conversations.update(peerId, { pinned });
  }

  async togglePin(peerId: number): Promise<boolean> {
    const existing = await this.db.conversations.get(peerId);
    if (!existing) return false;
    const next = !existing.pinned;
    await this.db.conversations.update(peerId, { pinned: next });
    return next;
  }

  async setMuted(peerId: number, muted: boolean): Promise<void> {
    await this.db.conversations.update(peerId, { muted });
  }

  async toggleMute(peerId: number): Promise<boolean> {
    const existing = await this.db.conversations.get(peerId);
    if (!existing) return false;
    const next = !existing.muted;
    await this.db.conversations.update(peerId, { muted: next });
    return next;
  }

  async setUnreadCount(peerId: number, unreadCount: number): Promise<void> {
    const safe = Math.max(0, unreadCount);
    const patch: Partial<LocalConversation> = { unreadCount: safe };
    if (safe === 0) {
      patch.manualUnread = false;
    }
    await this.db.conversations.update(peerId, patch);
  }

  async setManualUnread(peerId: number, manualUnread: boolean): Promise<void> {
    await this.db.conversations.update(peerId, { manualUnread });
  }

  async setRemark(peerId: number, remark: string): Promise<void> {
    const clean = remark.trim();
    await this.db.conversations.update(peerId, {
      remark: clean.length > 0 ? clean : undefined
    });
  }

  async clearHistory(peerId: number): Promise<void> {
    await this.db.conversations.update(peerId, {
      lastMsgPreview: '',
      unreadCount: 0,
      manualUnread: false,
      pinnedMessageId: null,
      pinnedPreview: ''
    });
  }

  async setBurnTtlSeconds(peerId: number, burnTtlSeconds: number): Promise<void> {
    await this.db.conversations.update(peerId, { burnTtlSeconds: Math.max(0, burnTtlSeconds) });
  }

  async setDraftText(peerId: number, draftText: string): Promise<void> {
    const normalized = draftText.trim().length > 0 ? draftText : '';
    await this.db.conversations.update(peerId, { draftText: normalized });
  }

  async setSafetyVerifiedDigits(peerId: number, digits: string | null): Promise<void> {
    const normalized = digits && digits.trim().length > 0 ? digits.trim() : null;
    await this.db.conversations.update(peerId, { safetyVerifiedDigits: normalized });
  }

  async touchWithMessage(params: {
    peerId: number;
    peerUsername?: string;
    peerNickname?: string;
    peerAvatar?: string;
    preview: string;
    timestamp: number;
    incrementUnread: boolean;
  }): Promise<LocalConversation> {
    const existing = await this.db.conversations.get(params.peerId);
    if (existing) {
      const updated: LocalConversation = {
        ...existing,
        peerUsername: params.peerUsername || existing.peerUsername,
        peerNickname: params.peerNickname || existing.peerNickname,
        peerAvatar: params.peerAvatar ?? existing.peerAvatar,
        lastMsgPreview: params.preview,
        lastMsgAt: Math.max(existing.lastMsgAt, params.timestamp),
        unreadCount: params.incrementUnread ? existing.unreadCount + 1 : existing.unreadCount,
        manualUnread: params.incrementUnread ? false : existing.manualUnread
      };
      await this.db.conversations.put(updated);
      return updated;
    }

    const created: LocalConversation = {
      peerId: params.peerId,
      peerUsername: params.peerUsername || `user_${params.peerId}`,
      peerNickname: params.peerNickname || params.peerUsername || `用户 #${params.peerId}`,
      peerAvatar: params.peerAvatar || '',
      lastMsgPreview: params.preview,
      lastMsgAt: params.timestamp,
      unreadCount: params.incrementUnread ? 1 : 0,
      pinned: false,
      muted: false,
      burnTtlSeconds: 0
    };
    await this.db.conversations.put(created);
    return created;
  }

  async deleteLocal(peerId: number): Promise<void> {
    await this.db.conversations.delete(peerId);
  }

  async setPinnedMessage(
    peerId: number,
    pinnedMessageId: string | null,
    pinnedPreview = ''
  ): Promise<void> {
    await this.db.conversations.update(peerId, {
      pinnedMessageId,
      pinnedPreview: pinnedMessageId ? pinnedPreview : ''
    });
  }

  async clearPinnedMessageIfMatches(peerId: number, targetIds: string[]): Promise<boolean> {
    if (targetIds.length === 0) return false;
    const conv = await this.db.conversations.get(peerId);
    if (!conv?.pinnedMessageId || !targetIds.includes(conv.pinnedMessageId)) {
      return false;
    }
    await this.db.conversations.update(peerId, {
      pinnedMessageId: null,
      pinnedPreview: ''
    });
    return true;
  }

  async updatePinnedPreviewIfMatches(
    peerId: number,
    messageId: string,
    preview: string
  ): Promise<boolean> {
    const conv = await this.db.conversations.get(peerId);
    if (!conv?.pinnedMessageId || conv.pinnedMessageId !== messageId) {
      return false;
    }
    await this.db.conversations.update(peerId, { pinnedPreview: preview });
    return true;
  }
}

export function getConversationDAO(userId?: number | null): ConversationDAO {
  return new ConversationDAO(getChatLocalDB(userId));
}
