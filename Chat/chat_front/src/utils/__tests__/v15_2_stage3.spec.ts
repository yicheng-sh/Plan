import 'fake-indexeddb/auto';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ElMessage } from 'element-plus';
import { ChatLocalDatabase, deleteChatLocalDB, getChatLocalDB } from '@/db/index';
import { MessageDAO, getMessageDAO } from '@/db/messageDao';
import { getConversationDAO } from '@/db/conversationDao';
import { ChatWSClient, chatWSClient } from '@/ws/wsClient';
import { getCryptoProvider, resetCryptoProvider } from '@/crypto/index';
import { store } from '@/store/index';
import { createHttpClient, setAuthExpiredHandler, tokenStorage } from '@/api/http';
import * as userApi from '@/api/user';
import * as mediaRegistry from '@/utils/mediaUrlRegistry';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import type { LocalMessage } from '@/types/message';

function makeMsg(overrides: Partial<LocalMessage> & { id: string; peerId: number; createdAt: number }): LocalMessage {
  return {
    serverMsgId: `srv_${overrides.id}`,
    senderId: overrides.direction === 'out' ? 1 : overrides.peerId,
    direction: 'in',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: `msg-${overrides.id}`,
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: 'delivered',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    ...overrides
  };
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe('V1.5.2 Stage 3: WS errors, session teardown, ownership checks, cursor pagination & i18n parity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    store.commit('CLEAR_SESSION');
    store.commit('SET_INITIALIZED', false);
  });

  it('#12 & #18: rejects cross-peer or wrong-direction revoke and cross-peer reaction', async () => {
    const db = new ChatLocalDatabase(`Stage3Ownership_${Date.now()}`);
    try {
      const dao = new MessageDAO(db);
      await dao.put(makeMsg({ id: 'm_in_peer2', peerId: 2, direction: 'in', createdAt: 1000 }));
      await dao.put(makeMsg({ id: 'm_out_peer2', peerId: 2, direction: 'out', createdAt: 2000 }));

      // Cross-peer revoke (peer 3 trying to revoke peer 2's message) -> MUST be rejected
      expect(
        await dao.markRevoked('m_in_peer2', { expectedPeerId: 3, expectedDirection: 'in' })
      ).toBeUndefined();

      // Wrong direction (peer 2 trying to revoke my outgoing message) -> MUST be rejected
      expect(
        await dao.markRevoked('m_out_peer2', { expectedPeerId: 2, expectedDirection: 'in' })
      ).toBeUndefined();

      // Legitimate peer revoke (peer 2 revoking peer 2's incoming message) -> succeeds
      const revoked = await dao.markRevoked('m_in_peer2', {
        expectedPeerId: 2,
        expectedDirection: 'in'
      });
      expect(revoked?.status).toBe('revoked');

      // Cross-peer reaction (peer 3 targeting peer 2's message) -> MUST be rejected
      expect(await dao.applyMessageReaction('m_out_peer2', '👍', 3, 'add', 3)).toBeUndefined();
      // Same-peer reaction -> succeeds
      const reacted = await dao.applyMessageReaction('m_out_peer2', '👍', 2, 'add', 2);
      expect(reacted?.reactions?.['👍']).toEqual([2]);
    } finally {
      db.close();
      await db.delete();
    }
  });

  it('#16: MessageDAO cursor pagination uses [peerId+createdAt] with accurate hasMore & chronological order', async () => {
    const db = new ChatLocalDatabase(`Stage3Cursor_${Date.now()}`);
    try {
      const dao = new MessageDAO(db);
      const total = 120;
      // Insert messages for peer 7 (and noise for peer 9) including shared timestamps
      for (let i = 1; i <= total; i += 1) {
        const ts = i <= 5 ? 5000 : 5000 + i * 10;
        await dao.put(
          makeMsg({
            id: `m_${String(i).padStart(3, '0')}`,
            peerId: 7,
            createdAt: ts
          })
        );
      }
      await dao.put(makeMsg({ id: 'other_peer_msg', peerId: 9, createdAt: 999999 }));

      const page1 = await dao.listByPeerLatest(7, 50);
      expect(page1.messages).toHaveLength(50);
      expect(page1.hasMore).toBe(true);
      expect(page1.messages[0].id).toBe('m_071');
      expect(page1.messages[49].id).toBe('m_120');

      const exclude1 = new Set(page1.messages.map((m) => m.id));
      const page2 = await dao.listByPeerBefore(7, page1.messages[0].createdAt, 50, exclude1);
      expect(page2.messages).toHaveLength(50);
      expect(page2.hasMore).toBe(true);
      expect(page2.messages[0].id).toBe('m_021');
      expect(page2.messages[49].id).toBe('m_070');

      const exclude2 = new Set([...exclude1, ...page2.messages.map((m) => m.id)]);
      const page3 = await dao.listByPeerBefore(7, page2.messages[0].createdAt, 50, exclude2);
      expect(page3.messages).toHaveLength(20);
      expect(page3.hasMore).toBe(false);
      expect(page3.messages[0].id).toBe('m_001');
      expect(page3.messages[19].id).toBe('m_020');

      // Jump to historical message m_030 includes m_030 plus older buffer & tail
      const jumped = await dao.listByPeerIncludingMessage(7, 'm_030', 50);
      expect(jumped.found).toBe(true);
      expect(jumped.hasMore).toBe(true);
      expect(jumped.messages.some((m) => m.id === 'm_030')).toBe(true);
      expect(jumped.messages[jumped.messages.length - 1].id).toBe('m_120');
    } finally {
      db.close();
      await db.delete();
    }
  });

  it('#8 & #20: restoreSession keeps tokens on 502 network errors and runs full cleanup on 401', async () => {
    const warnSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => undefined }) as never);
    const revokeAllSpy = vi.spyOn(mediaRegistry, 'revokeAllMediaObjectUrls');

    store.commit('SET_AUTH_SESSION', {
      tokens: {
        access_token: 'access_keep_me',
        refresh_token: 'refresh_keep_me',
        expires_in: 900
      },
      user: {
        id: 50,
        username: 'alice50',
        nickname: 'Alice',
        avatar_url: '',
        bio: '',
        hide_online: false,
        hide_read_receipt: false,
        allow_search_by_username: true
      }
    });

    // 502 Bad Gateway must NOT clear tokens
    const profileSpy = vi.spyOn(userApi, 'fetchMyProfile').mockRejectedValueOnce({
      response: { status: 502 }
    });
    const ok502 = await store.dispatch('restoreSession');
    expect(ok502).toBe(false);
    expect(tokenStorage.getAccessToken()).toBe('access_keep_me');
    expect(tokenStorage.getRefreshToken()).toBe('refresh_keep_me');
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // 401 Unauthorized MUST clear session AND run full runtime teardown
    profileSpy.mockRejectedValueOnce({
      response: { status: 401 }
    });
    const ok401 = await store.dispatch('restoreSession');
    expect(ok401).toBe(false);
    expect(tokenStorage.getAccessToken()).toBeNull();
    expect(tokenStorage.getRefreshToken()).toBeNull();
    expect(revokeAllSpy).toHaveBeenCalled();
  });

  it('#6: ChatWSClient cancels send timeout and invokes onServerError on server error frame', () => {
    vi.useFakeTimers();
    const client = new ChatWSClient();
    const onSendTimeout = vi.fn();
    const onServerError = vi.fn();
    client.setHandlers({ onSendTimeout, onServerError });

    const sentFrames: string[] = [];
    const fakeSocket = {
      readyState: 1,
      send: (raw: string) => {
        sentFrames.push(raw);
      },
      close: vi.fn()
    };
    const origWS = globalThis.WebSocket;
    (globalThis as unknown as { WebSocket: { OPEN: number; CONNECTING: number } }).WebSocket = {
      OPEN: 1,
      CONNECTING: 0
    };
    try {
      (client as unknown as { socket: unknown }).socket = fakeSocket;
      const queued = client.sendMessage({
        client_msg_id: 'cli_err_1',
        to_user_id: 2,
        envelope_type: 2,
        ciphertext: 'abc'
      });
      expect(queued).toBe(true);
      expect(sentFrames).toHaveLength(1);

      // Simulate server returning error frame for cli_err_1
      (client as unknown as { handleRawFrame: (raw: string) => void }).handleRawFrame(
        JSON.stringify({
          type: 'error',
          req_id: 'cli_err_1',
          payload: {
            code: 403,
            client_msg_id: 'cli_err_1',
            message: '对方已将你拉黑'
          }
        })
      );

      expect(onServerError).toHaveBeenCalledTimes(1);
      expect(onServerError).toHaveBeenCalledWith({
        code: 403,
        client_msg_id: 'cli_err_1',
        req_id: 'cli_err_1',
        message: '对方已将你拉黑'
      });

      // Advance past 10s send timeout -> timer was already cleared, so onSendTimeout must NOT fire!
      vi.advanceTimersByTime(15000);
      expect(onSendTimeout).not.toHaveBeenCalled();
    } finally {
      (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = origWS;
    }
  });

  it('#17 & #21: revoking incoming message and deleting local conversation revoke cached media ObjectURLs', async () => {
    const userId = 961;
    const peerId = 962;
    await deleteChatLocalDB(userId);
    const db = getChatLocalDB(userId);
    const dao = getMessageDAO(userId);
    const revokeSpy = vi.spyOn(mediaRegistry, 'revokeMediaObjectUrl');

    store.commit('SET_USER', {
      id: userId,
      username: 'u961',
      nickname: 'U961',
      avatar_url: '',
      bio: '',
      hide_online: false,
      hide_read_receipt: false,
      allow_search_by_username: true
    });

    try {
      await dao.put(makeMsg({ id: 'media_in_1', peerId, direction: 'in', createdAt: 1000 }));
      await dao.put(makeMsg({ id: 'media_in_2', peerId, direction: 'in', createdAt: 2000 }));

      // #17: incoming revoke triggers revokeMediaObjectUrl for media_in_1
      await store.dispatch('handleIncomingRevoke', {
        peer_id: peerId,
        target_client_msg_id: 'media_in_1'
      });
      expect(revokeSpy).toHaveBeenCalledWith('media_in_1');

      revokeSpy.mockClear();
      // #21: deleteLocalConversation revokes media ObjectURLs for all remaining messages before deleting
      await store.dispatch('deleteLocalConversation', peerId);
      expect(revokeSpy).toHaveBeenCalledWith('media_in_1');
      expect(revokeSpy).toHaveBeenCalledWith('media_in_2');
      expect(await db.messages.where('peerId').equals(peerId).count()).toBe(0);
    } finally {
      await deleteChatLocalDB(userId);
    }
  });

  it('#8 edge case: HTTP 401 refresh preserves tokens on transient 502 and clears only on 401/403', async () => {
    const client = createHttpClient();
    const expiredSpy = vi.fn();
    setAuthExpiredHandler(expiredSpy);

    const make401Adapter = () => async (config: Parameters<typeof axios.request>[0]) => {
      throw new AxiosError(
        'Unauthorized',
        'ERR_BAD_REQUEST',
        config as never,
        null,
        {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config: config as never,
          data: { code: 40102, message: 'token expired' }
        }
      );
    };

    try {
      // 1. Transient 502 during /auth/refresh must preserve tokens and NOT trigger authExpiredHandler
      tokenStorage.setTokens({
        access_token: 'expired-access',
        refresh_token: 'still-valid-refresh',
        expires_in: 1800
      });
      const postSpy = vi.spyOn(axios, 'post').mockRejectedValueOnce(
        new AxiosError('Bad Gateway', 'ERR_BAD_RESPONSE', undefined, null, {
          status: 502,
          statusText: 'Bad Gateway',
          headers: {},
          config: { headers: new AxiosHeaders() },
          data: {}
        })
      );

      await expect(client.get('/users/me', { adapter: make401Adapter() })).rejects.toThrow();
      expect(expiredSpy).not.toHaveBeenCalled();
      expect(tokenStorage.getRefreshToken()).toBe('still-valid-refresh');

      // 2. Real 401 from /auth/refresh (e.g. password changed / refresh expired) must clear tokens & fire handler
      postSpy.mockRejectedValueOnce(
        new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', undefined, null, {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config: { headers: new AxiosHeaders() },
          data: { code: 40103, message: 'refresh revoked' }
        })
      );

      await expect(client.get('/users/me', { adapter: make401Adapter() })).rejects.toThrow();
      expect(expiredSpy).toHaveBeenCalledTimes(1);
      expect(tokenStorage.getAccessToken()).toBeNull();
      expect(tokenStorage.getRefreshToken()).toBeNull();
    } finally {
      setAuthExpiredHandler(null);
      tokenStorage.clearTokens();
    }
  });

  it('ignores cross-conversation pin_update without leaking another peer preview while still sending ACK', async () => {
    const userId = 971;
    const victimPeerId = 972;
    const attackerPeerId = 973;
    await deleteChatLocalDB(userId);
    resetCryptoProvider();

    const msgDAO = getMessageDAO(userId);
    const convDAO = getConversationDAO(userId);
    const sendAckSpy = vi.spyOn(chatWSClient, 'sendAck').mockImplementation(() => true);

    store.commit('SET_USER', {
      id: userId,
      username: 'u971',
      nickname: 'U971',
      avatar_url: '',
      bio: '',
      hide_online: false,
      hide_read_receipt: false,
      allow_search_by_username: true
    });

    try {
      await convDAO.touchWithMessage({
        peerId: attackerPeerId,
        peerUsername: 'attacker',
        peerNickname: 'Attacker',
        preview: 'hi',
        timestamp: 1000,
        incrementUnread: false
      });
      await msgDAO.put(
        makeMsg({
          id: 'victim_secret_msg',
          peerId: victimPeerId,
          senderId: victimPeerId,
          direction: 'in',
          createdAt: 1500,
          plaintextPayload: {
            v: 1,
            type: 'text',
            text: 'TOP_SECRET_BANK_PIN_9999',
            reply_to: null,
            burn_ttl: 0,
            view_once: false
          }
        })
      );

      const encrypted = await getCryptoProvider().encrypt(attackerPeerId, {
        v: 1,
        type: 'pin_update',
        text: 'forged',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        pin_target_id: 'victim_secret_msg'
      });

      await store.dispatch('handleIncomingDeliver', {
        server_msg_id: 'srv_pin_cross_1',
        client_msg_id: 'cli_pin_cross_1',
        from_user_id: attackerPeerId,
        envelope_type: encrypted.envelopeType,
        ciphertext: encrypted.ciphertext,
        created_at: 2000
      });

      const attackerConv = await convDAO.getByPeerId(attackerPeerId);
      expect(attackerConv?.pinnedMessageId ?? null).toBeNull();
      expect(attackerConv?.pinnedPreview ?? '').not.toContain('TOP_SECRET_BANK_PIN_9999');
      expect(sendAckSpy).toHaveBeenCalledWith({
        server_msg_id: 'srv_pin_cross_1',
        client_msg_id: 'cli_pin_cross_1',
        ack_type: 'client_delivered',
        peer_id: attackerPeerId
      });
    } finally {
      await deleteChatLocalDB(userId);
    }
  });

  it('rejects cross-conversation edit in MessageDAO and handleIncomingDeliver while still sending ACK', async () => {
    const userId = 981;
    const victimPeerId = 982;
    const attackerPeerId = 983;
    await deleteChatLocalDB(userId);
    resetCryptoProvider();

    const msgDAO = getMessageDAO(userId);
    const sendAckSpy = vi.spyOn(chatWSClient, 'sendAck').mockImplementation(() => true);

    store.commit('SET_USER', {
      id: userId,
      username: 'u981',
      nickname: 'U981',
      avatar_url: '',
      bio: '',
      hide_online: false,
      hide_read_receipt: false,
      allow_search_by_username: true
    });

    try {
      await msgDAO.put(
        makeMsg({
          id: 'cross_edit_target',
          peerId: victimPeerId,
          senderId: attackerPeerId,
          direction: 'in',
          createdAt: 1000,
          plaintextPayload: {
            v: 1,
            type: 'text',
            text: 'original intact text',
            reply_to: null,
            burn_ttl: 0,
            view_once: false
          }
        })
      );

      // Direct DAO check with mismatched expectedPeerId must reject
      const directResult = await msgDAO.editMessageText(
        'cross_edit_target',
        'tampered via dao',
        2000,
        attackerPeerId,
        attackerPeerId
      );
      expect(directResult).toBeUndefined();

      // Store handleIncomingDeliver edit from attackerPeerId must also reject and still ACK
      const encrypted = await getCryptoProvider().encrypt(attackerPeerId, {
        v: 1,
        type: 'edit',
        text: 'tampered via ws',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        edit_target_id: 'cross_edit_target'
      });
      await store.dispatch('handleIncomingDeliver', {
        server_msg_id: 'srv_edit_cross_1',
        client_msg_id: 'cli_edit_cross_1',
        from_user_id: attackerPeerId,
        envelope_type: encrypted.envelopeType,
        ciphertext: encrypted.ciphertext,
        created_at: 2100
      });

      const stored = await msgDAO.getById('cross_edit_target');
      expect(stored?.plaintextPayload.text).toBe('original intact text');
      expect(stored?.editedAt).toBeUndefined();
      expect(sendAckSpy).toHaveBeenCalledWith({
        server_msg_id: 'srv_edit_cross_1',
        client_msg_id: 'cli_edit_cross_1',
        ack_type: 'client_delivered',
        peer_id: attackerPeerId
      });
    } finally {
      await deleteChatLocalDB(userId);
    }
  });

  it('keeps zh-CN.ts and en-US.ts i18n keys 100% synchronized (0 diff)', () => {
    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
  });
});
