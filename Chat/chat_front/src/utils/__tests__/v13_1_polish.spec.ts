import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/store/index';
import { deleteChatLocalDB } from '@/db/index';
import { getConversationDAO } from '@/db/conversationDao';
import { getMessageDAO } from '@/db/messageDao';
import { resetCryptoProvider, setCryptoProvider } from '@/crypto/index';
import type { CryptoProvider, EncryptedEnvelope } from '@/crypto/types';
import { chatWSClient } from '@/ws/wsClient';
import {
  getMediaObjectUrl,
  registerMediaObjectUrl,
  revokeAllMediaObjectUrls
} from '@/utils/mediaUrlRegistry';
import { animatingMessages, clearMessageAnimating } from '@/utils/visualTrust';
import type { LocalMessage, MessagePlaintext } from '@/types/message';

const TEST_USER_ID = 9131;
const TEST_PEER_ID = 9231;

function makeMessage(id: string, createdAt: number, text: string): LocalMessage {
  return {
    id,
    serverMsgId: `srv_${id}`,
    peerId: TEST_PEER_ID,
    senderId: TEST_USER_ID,
    direction: 'out',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text,
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: 'sent',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    createdAt
  };
}

describe('V1.3.1 Audit Polish: real ciphertext wave source, pagination window, and single-delete sync', () => {
  beforeEach(async () => {
    localStorage.clear();
    animatingMessages.clear();
    revokeAllMediaObjectUrls();
    await deleteChatLocalDB(TEST_USER_ID);

    store.commit('CLEAR_SESSION');
    store.commit('SET_USER', {
      id: TEST_USER_ID,
      username: 'audit_me',
      nickname: 'Audit Me',
      avatar_url: '',
      bio: '',
      hide_online: false,
      hide_read_receipt: false,
      created_at: new Date().toISOString()
    });
    store.commit('SET_CONTACTS', [
      {
        peer_id: TEST_PEER_ID,
        username: 'audit_peer',
        nickname: 'Audit Peer',
        avatar_url: '',
        bio: '',
        status: 1,
        created_at: new Date().toISOString()
      }
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    resetCryptoProvider();
    animatingMessages.clear();
    revokeAllMediaObjectUrls();
    store.commit('CLEAR_SESSION');
    await deleteChatLocalDB(TEST_USER_ID);
  });

  it('Fix 2: preserves 50-item pagination window (50 -> 51, not 81) on incoming message & status ack', async () => {
    const msgDAO = getMessageDAO(TEST_USER_ID);
    const convDAO = getConversationDAO(TEST_USER_ID);
    await convDAO.upsertFromContact({
      peer_id: TEST_PEER_ID,
      username: 'audit_peer',
      nickname: 'Audit Peer',
      avatar_url: '',
      bio: '',
      status: 1,
      created_at: new Date().toISOString()
    });

    const baseTs = 1_760_000_000_000;
    for (let i = 1; i <= 80; i += 1) {
      await msgDAO.put(makeMessage(`hist_${String(i).padStart(3, '0')}`, baseTs + i * 1000, `history #${i}`));
    }

    await store.dispatch('loadMessages', TEST_PEER_ID);
    expect(store.state.messagesByPeer[TEST_PEER_ID]).toHaveLength(50);
    expect(store.state.hasMoreHistoryByPeer[TEST_PEER_ID]).toBe(true);

    const mockProvider: CryptoProvider = {
      name: 'mock-signal',
      encrypt: async (): Promise<EncryptedEnvelope> => ({
        envelopeType: 2,
        ciphertext: 'U2lnbmFsV2lyZUNpcGhlcnRleHQwMTIzNDU2Nzg5'
      }),
      decrypt: async (): Promise<MessagePlaintext> => ({
        v: 1,
        type: 'text',
        text: 'fresh incoming #81',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      })
    };
    setCryptoProvider(mockProvider);
    vi.spyOn(chatWSClient, 'sendAck').mockImplementation(() => true);

    await store.dispatch('handleIncomingDeliver', {
      server_msg_id: 'srv_81',
      client_msg_id: 'incoming_081',
      from_user_id: TEST_PEER_ID,
      envelope_type: 2,
      ciphertext: 'U2lnbmFsV2lyZUNpcGhlcnRleHQwMTIzNDU2Nzg5',
      created_at: baseTs + 81 * 1000
    });

    // Window grows cleanly by 1 slot (50 -> 51) instead of loading all 81 messages
    expect(store.state.messagesByPeer[TEST_PEER_ID]).toHaveLength(51);
    expect(store.state.hasMoreHistoryByPeer[TEST_PEER_ID]).toBe(true);

    // Subsequent status ACK preserves the exact 51-message window
    await store.dispatch('handleIncomingAck', {
      server_msg_id: 'srv_hist_080',
      client_msg_id: 'hist_080',
      ack_type: 'client_delivered'
    });
    expect(store.state.messagesByPeer[TEST_PEER_ID]).toHaveLength(51);
    expect(store.state.hasMoreHistoryByPeer[TEST_PEER_ID]).toBe(true);
  });

  it('Fix 3: single-message local delete revokes media ObjectURL and rolls back sidebar preview cleanly', async () => {
    const msgDAO = getMessageDAO(TEST_USER_ID);
    const convDAO = getConversationDAO(TEST_USER_ID);
    const baseTs = 1_760_100_000_000;

    await convDAO.upsertFromContact({
      peer_id: TEST_PEER_ID,
      username: 'audit_peer',
      nickname: 'Audit Peer',
      avatar_url: '',
      bio: '',
      status: 1,
      created_at: new Date(baseTs).toISOString()
    });

    const msg1 = makeMessage('del_msg_1', baseTs + 1000, 'First visible message');
    const msg2 = makeMessage('del_msg_2', baseTs + 2000, 'Latest message to delete');
    await msgDAO.put(msg1);
    await msgDAO.put(msg2);
    await convDAO.touchWithMessage({
      peerId: TEST_PEER_ID,
      preview: msg2.plaintextPayload.text,
      timestamp: msg2.createdAt,
      incrementUnread: false
    });
    store.commit('SET_CONVERSATIONS', await convDAO.listSorted());
    await store.dispatch('loadMessages', TEST_PEER_ID);

    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    registerMediaObjectUrl(msg2.id, 'blob:mock-media-url-2');
    expect(getMediaObjectUrl(msg2.id)).toBe('blob:mock-media-url-2');

    // Delete latest message -> sidebar preview rolls back to msg1 and ObjectURL is revoked
    await store.dispatch('deleteLocalMessage', msg2);
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-media-url-2');
    expect(getMediaObjectUrl(msg2.id)).toBeUndefined();
    expect(store.state.messagesByPeer[TEST_PEER_ID].map((m) => m.id)).toEqual(['del_msg_1']);
    expect(store.state.conversations.find((c) => c.peerId === TEST_PEER_ID)?.lastMsgPreview).toBe(
      'First visible message'
    );

    // Delete remaining message -> sidebar preview clears to empty string (no stale text)
    await store.dispatch('deleteLocalMessage', msg1);
    expect(store.state.messagesByPeer[TEST_PEER_ID]).toHaveLength(0);
    expect(store.state.conversations.find((c) => c.peerId === TEST_PEER_ID)?.lastMsgPreview).toBe('');
  });

  it('Fix 1: sendTextMessage populates real Signal cryptoProof before arming encrypt-out animation', async () => {
    const convDAO = getConversationDAO(TEST_USER_ID);
    await convDAO.upsertFromContact({
      peer_id: TEST_PEER_ID,
      username: 'audit_peer',
      nickname: 'Audit Peer',
      avatar_url: '',
      bio: '',
      status: 1,
      created_at: new Date().toISOString()
    });
    store.commit('SET_CONVERSATIONS', await convDAO.listSorted());

    const realCiphertext = 'MwoxBQgBEiE5RealSignalDoubleRatchetCiphertextPayload2026==';
    let animatingDuringEncrypt = false;

    const mockProvider: CryptoProvider = {
      name: 'mock-signal',
      encrypt: async (): Promise<EncryptedEnvelope> => {
        animatingDuringEncrypt = animatingMessages.size > 0;
        return {
          envelopeType: 2,
          ciphertext: realCiphertext
        };
      },
      decrypt: async (): Promise<MessagePlaintext> => ({
        v: 1,
        type: 'text',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      })
    };
    setCryptoProvider(mockProvider);
    vi.spyOn(chatWSClient, 'sendMessage').mockReturnValue(true);

    const sent = (await store.dispatch('sendTextMessage', {
      peerId: TEST_PEER_ID,
      text: 'Secret Signal message'
    })) as LocalMessage | null;

    expect(sent).not.toBeNull();
    // Animation must NOT have armed prematurely before real ciphertext existed
    expect(animatingDuringEncrypt).toBe(false);
    // Animation is armed once cryptoProof is populated with the real wire ciphertext
    expect(animatingMessages.get(sent!.id)).toBe('encrypt-out');
    expect(sent!.cryptoProof?.ciphertextPreview).toBe(realCiphertext);
    expect(sent!.cryptoProof?.ciphertextBytes).toBe(realCiphertext.length);

    const inStore = store.state.messagesByPeer[TEST_PEER_ID].find((m) => m.id === sent!.id);
    expect(inStore?.cryptoProof?.ciphertextPreview).toBe(realCiphertext);

    clearMessageAnimating(sent!.id);
  });
});
