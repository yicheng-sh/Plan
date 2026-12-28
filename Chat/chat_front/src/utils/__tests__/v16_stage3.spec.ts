import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/store/index';
import { deleteChatLocalDB, getChatLocalDB } from '@/db/index';
import { getMessageDAO } from '@/db/messageDao';
import { getConversationDAO } from '@/db/conversationDao';
import { setCryptoProvider, resetCryptoProvider } from '@/crypto/index';
import type { CryptoProvider } from '@/crypto/types';
import { httpClient } from '@/api/http';
import * as userApi from '@/api/user';
import { chatWSClient } from '@/ws/wsClient';
import { getContactRemark, setContactRemark } from '@/utils/contactRemark';
import type { LocalMessage, MessagePlaintext, MsgSendPayload } from '@/types/message';

const USER_ID = 9301;
const PEER_ID = 9302;

function seedTestUser(): void {
  store.commit('SET_USER', {
    id: USER_ID,
    username: 'stage3_alice',
    nickname: 'Stage3 Alice',
    avatar_url: '',
    bio: '',
    hide_online: false,
    hide_read_receipt: false,
    allow_search_by_username: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  });
}

describe('V1.6 Stage 3 — Double-Ratchet-Safe Auto-Resend Queue, Device Conflict Guide & Account Deletion', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await store.dispatch('cleanupSessionRuntime');
    await deleteChatLocalDB(USER_ID);
    seedTestUser();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await store.dispatch('cleanupSessionRuntime');
    resetCryptoProvider();
    await deleteChatLocalDB(USER_ID);
  });

  it('queues offline outgoing messages in FIFO order without double-encrypting an already-ratcheted envelope', async () => {
    const convDAO = getConversationDAO(USER_ID);
    await convDAO.upsertFromContact({
      peer_id: PEER_ID,
      username: 'stage3_bob',
      nickname: 'Stage3 Bob',
      avatar_url: '',
      bio: '',
      status: 1,
      created_at: new Date().toISOString()
    });
    store.commit('SET_CONVERSATIONS', await convDAO.listSorted());

    const encryptCalls: string[] = [];
    let ratchetStep = 0;
    const mockCrypto: CryptoProvider = {
      name: 'ratchet-spy',
      encrypt: async (_peerId, plaintext) => {
        encryptCalls.push(plaintext.text);
        ratchetStep += 1;
        return {
          envelopeType: 2,
          ciphertext: `ratchet_step_${ratchetStep}_payload_${btoa(plaintext.text)}`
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
    setCryptoProvider(mockCrypto);

    // 1. Offline: WS sendMessage returns false
    store.commit('SET_WS_STATE', 'disconnected');
    const sentPayloads: MsgSendPayload[] = [];
    const wsSendSpy = vi.spyOn(chatWSClient, 'sendMessage').mockImplementation((payload) => {
      if (store.state.wsState !== 'connected') {
        return false;
      }
      sentPayloads.push(payload);
      return true;
    });

    const m1 = (await store.dispatch('sendTextMessage', {
      peerId: PEER_ID,
      text: 'Offline Msg 1'
    })) as LocalMessage;
    const m2 = (await store.dispatch('sendTextMessage', {
      peerId: PEER_ID,
      text: 'Offline Msg 2'
    })) as LocalMessage;
    const m3 = (await store.dispatch('sendTextMessage', {
      peerId: PEER_ID,
      text: 'Offline Msg 3'
    })) as LocalMessage;

    expect(m1.status).toBe('queued');
    expect(m2.status).toBe('queued');
    expect(m3.status).toBe('queued');
    expect(encryptCalls).toEqual(['Offline Msg 1', 'Offline Msg 2', 'Offline Msg 3']);
    expect(sentPayloads).toHaveLength(0);

    const msgDAO = getMessageDAO(USER_ID);
    const queuedInDb = await msgDAO.listQueuedOutgoing();
    expect(queuedInDb.map((q) => q.id)).toEqual([m1.id, m2.id, m3.id]);
    const originalCipher1 = queuedInDb[0].pendingEnvelope?.ciphertext;
    const originalCipher2 = queuedInDb[1].pendingEnvelope?.ciphertext;
    const originalCipher3 = queuedInDb[2].pendingEnvelope?.ciphertext;
    expect(originalCipher1).toContain('ratchet_step_1_');

    // 2. Reconnect: flushQueuedMessages sends in strict FIFO order WITHOUT calling encrypt() again!
    store.commit('SET_WS_STATE', 'connected');
    await store.dispatch('flushQueuedMessages');

    expect(wsSendSpy).toHaveBeenCalledTimes(6); // 3 offline attempts + 3 reconnect flushes
    expect(encryptCalls).toHaveLength(3); // ZERO duplicate ratchet steps!
    expect(sentPayloads.map((p) => p.client_msg_id)).toEqual([m1.id, m2.id, m3.id]);
    expect(sentPayloads.map((p) => p.ciphertext)).toEqual([
      originalCipher1,
      originalCipher2,
      originalCipher3
    ]);

    // 3. Server ACKs transition messages to 'sent' and clear pendingEnvelope from IndexedDB
    for (const msg of [m1, m2, m3]) {
      await store.dispatch('handleIncomingAck', {
        server_msg_id: `srv_${msg.id}`,
        client_msg_id: msg.id,
        ack_type: 'server_received',
        peer_id: PEER_ID
      });
    }
    const afterAck1 = await msgDAO.getById(m1.id);
    expect(afterAck1?.status).toBe('sent');
    expect(afterAck1?.pendingEnvelope).toBeNull();
    expect(await msgDAO.listQueuedOutgoing()).toHaveLength(0);
  });

  it('skips decrypt() and immediately sends client_delivered ACK on duplicate incoming msg.deliver', async () => {
    const decryptSpy = vi.fn(async (): Promise<MessagePlaintext> => ({
      v: 1,
      type: 'text',
      text: 'Hello once',
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    }));
    setCryptoProvider({
      name: 'dedup-spy',
      encrypt: async () => ({ envelopeType: 2, ciphertext: 'enc' }),
      decrypt: decryptSpy
    });
    const ackSpy = vi.spyOn(chatWSClient, 'sendAck').mockReturnValue(true);

    const deliverFrame = {
      server_msg_id: 'srv_dup_1',
      client_msg_id: 'cli_dup_1',
      from_user_id: PEER_ID,
      envelope_type: 2,
      ciphertext: 'Y2lwaGVydGV4dA==',
      created_at: Date.now()
    };

    await store.dispatch('handleIncomingDeliver', deliverFrame);
    expect(decryptSpy).toHaveBeenCalledTimes(1);
    expect(ackSpy).toHaveBeenCalledTimes(1);

    // Duplicate redelivery of the exact same client_msg_id from the same peer
    await store.dispatch('handleIncomingDeliver', deliverFrame);
    expect(decryptSpy).toHaveBeenCalledTimes(1); // MUST NOT call Double Ratchet decrypt() twice!
    expect(ackSpy).toHaveBeenCalledTimes(2);
  });

  it('detects existing server device keys on new-device login and blocks silent overwrite until confirmed', async () => {
    const putSpy = vi.spyOn(httpClient, 'put').mockResolvedValue({
      data: { code: 0, message: 'ok', data: { remaining_count: 50 } }
    });
    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/keys/prekey-count')) {
        return { data: { code: 0, message: 'ok', data: { remaining_count: 50 } } };
      }
      return {
        data: {
          code: 0,
          message: 'ok',
          data: {
            user_id: USER_ID,
            registration_id: 4455,
            identity_pub_key: 'BExistingOldDeviceIdentityPublicKeyBase64Value==',
            signed_prekey_id: 1,
            signed_prekey_pub: 'BOldSignedPreKeyPubValueBase64==',
            signed_prekey_sig: 'BOldSignedPreKeySigValueBase64=='
          }
        }
      };
    });

    // Simulate login on a new browser (empty local IndexedDB, NOT justRegistered)
    await store.dispatch('initCryptoKeys');

    expect(getSpy).toHaveBeenCalledWith(`/keys/bundle/${USER_ID}`, { params: { readonly: 1 } });
    expect(store.state.deviceKeyConflictOpen).toBe(true);
    expect(store.state.cryptoReady).toBe(false);
    expect(store.state.deviceKeyConflictFingerprint).toContain('BExistingO');
    // Server keys were NOT silently overwritten!
    expect(putSpy).not.toHaveBeenCalled();

    // User explicitly confirms overwriting as a new device
    await store.dispatch('confirmOverwriteDeviceKeys');
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(store.state.deviceKeyConflictOpen).toBe(false);
    expect(store.state.cryptoReady).toBe(true);

    const db = getChatLocalDB(USER_ID);
    expect(await db.identity.count()).toBeGreaterThan(0);
  });

  it('deletes account via DELETE /users/me and purges local IndexedDB, remarks, and session runtime', async () => {
    const deleteApiSpy = vi.spyOn(userApi, 'deleteMyAccount').mockResolvedValue();
    setContactRemark(USER_ID, PEER_ID, 'My Secret Remark');
    expect(getContactRemark(USER_ID, PEER_ID)).toBe('My Secret Remark');

    const msgDAO = getMessageDAO(USER_ID);
    await msgDAO.put({
      id: 'local_msg_before_delete',
      serverMsgId: 'srv_99',
      peerId: PEER_ID,
      senderId: USER_ID,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'Sensitive local history',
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
      createdAt: Date.now()
    });

    await store.dispatch('deleteAccount', { password: 'StrongPassword!123' });

    expect(deleteApiSpy).toHaveBeenCalledWith('StrongPassword!123');
    expect(store.state.user).toBeNull();
    expect(getContactRemark(USER_ID, PEER_ID)).toBe('');
    const freshMsgDAO = getMessageDAO(USER_ID);
    expect(await freshMsgDAO.getById('local_msg_before_delete')).toBeUndefined();
  });
});
