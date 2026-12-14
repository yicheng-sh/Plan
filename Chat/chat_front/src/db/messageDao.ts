import { getChatLocalDB, type ChatLocalDatabase } from '@/db/index';
import type { LocalMessage, MessageStatus } from '@/types/message';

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

  async markOutgoingReadUpTo(peerId: number, upToMsgId: string): Promise<string[]> {
    const list = await this.listByPeer(peerId);
    const target = list.find((m) => m.id === upToMsgId || m.serverMsgId === upToMsgId);
    const cutoffTs = target ? target.createdAt : Number.MAX_SAFE_INTEGER;
    const updatedIds: string[] = [];

    await this.db.transaction('rw', this.db.messages, async () => {
      for (const msg of list) {
        if (
          msg.direction === 'out' &&
          msg.createdAt <= cutoffTs &&
          (msg.status === 'sending' || msg.status === 'sent' || msg.status === 'delivered')
        ) {
          await this.db.messages.update(msg.id, { status: 'read' });
          updatedIds.push(msg.id);
        }
      }
    });
    return updatedIds;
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

  async deleteLocal(id: string): Promise<void> {
    await this.db.messages.delete(id);
  }

  async deleteAllForPeer(peerId: number): Promise<void> {
    await this.db.messages.where('peerId').equals(peerId).delete();
  }
}

export function getMessageDAO(userId?: number | null): MessageDAO {
  return new MessageDAO(getChatLocalDB(userId));
}
