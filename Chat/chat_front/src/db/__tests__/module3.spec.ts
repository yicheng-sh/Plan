import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PassthroughCryptoProvider } from '@/crypto/passthroughProvider';
import { ChatLocalDatabase } from '@/db/index';
import { MessageDAO } from '@/db/messageDao';
import type { LocalMessage, MessagePlaintext } from '@/types/message';

describe('Module 3: PassthroughCryptoProvider', () => {
  it('encrypts and decrypts UTF-8 + Emoji plaintext payloads losslessly', async () => {
    const provider = new PassthroughCryptoProvider();
    const input: MessagePlaintext = {
      v: 1,
      type: 'text',
      text: '你好 CipherChat 🔐🚀',
      reply_to: 'prev-msg-1',
      burn_ttl: 0,
      view_once: false
    };

    const enc = await provider.encrypt(2, input);
    expect(enc.envelopeType).toBe(2);
    expect(enc.ciphertext).not.toContain('你好');

    const dec = await provider.decrypt(2, enc.envelopeType, enc.ciphertext);
    expect(dec).toEqual(input);
  });

  it('rejects corrupted or malformed ciphertext payloads', async () => {
    const provider = new PassthroughCryptoProvider();
    await expect(provider.decrypt(2, 2, '!!!not-base64!!!')).rejects.toThrow();
    await expect(provider.decrypt(2, 2, btoa('{"invalid":true}'))).rejects.toThrow();
  });
});

describe('Module 3: Dexie MessageDAO lifecycle', () => {
  let db: ChatLocalDatabase;
  let dao: MessageDAO;

  beforeEach(() => {
    db = new ChatLocalDatabase(`TestMsgDB_${Date.now()}_${Math.random().toString(16).slice(2)}`);
    dao = new MessageDAO(db);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  function makeMsg(id: string, createdAt: number, direction: 'in' | 'out', text: string): LocalMessage {
    return {
      id,
      serverMsgId: '',
      peerId: 99,
      senderId: direction === 'out' ? 1 : 99,
      direction,
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text,
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      },
      status: direction === 'out' ? 'sending' : 'delivered',
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt
    };
  }

  it('persists messages ordered by time, advances status, marks read, revokes, and deletes', async () => {
    await dao.put(makeMsg('m2', 2000, 'out', 'second'));
    await dao.put(makeMsg('m1', 1000, 'out', 'first'));
    await dao.put(makeMsg('m3', 3000, 'in', 'reply'));

    const ordered = await dao.listByPeer(99);
    expect(ordered.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);

    // Status transitions: sending -> sent -> delivered -> read
    await dao.updateStatus('m1', 'sent', 'srv-1');
    await dao.updateStatus('m2', 'delivered', 'srv-2');
    const updatedIds = await dao.markOutgoingReadUpTo(99, 'm2');
    expect(updatedIds).toEqual(['m1', 'm2']);

    const afterRead = await dao.listByPeer(99);
    expect(afterRead[0].status).toBe('read');
    expect(afterRead[0].serverMsgId).toBe('srv-1');
    expect(afterRead[1].status).toBe('read');

    // Bidirectional revoke physically clears plaintext text
    const revoked = await dao.markRevoked('m1');
    expect(revoked?.status).toBe('revoked');
    expect(revoked?.plaintextPayload.text).toBe('');

    // Local delete removes record completely
    await dao.deleteLocal('m3');
    const remaining = await dao.listByPeer(99);
    expect(remaining.map((m) => m.id)).toEqual(['m1', 'm2']);
  });
});
