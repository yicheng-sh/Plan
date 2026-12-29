import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tokenStorage, httpClient } from '@/api/http';
import { deleteChatLocalDB, getChatLocalDB } from '@/db/index';
import { getConversationDAO } from '@/db/conversationDao';
import { getMessageDAO } from '@/db/messageDao';
import {
  exportEncryptedHistoryBackup,
  importEncryptedHistoryBackup
} from '@/crypto/historyBackup';
import { store } from '@/store/index';
import { chatWSClient } from '@/ws/wsClient';
import type { LocalMessage } from '@/types/message';

describe('V1.6.3 Full-Stack Functional & State-Machine Integrity Regression', () => {
  const TEST_USER_ID = 9163;
  const EXPORT_SRC_USER_ID = 9164;

  afterEach(async () => {
    vi.restoreAllMocks();
    store.dispatch('cleanupSessionRuntime');
    await deleteChatLocalDB(TEST_USER_ID);
    await deleteChatLocalDB(EXPORT_SRC_USER_ID);
  });

  it('recovers stranded sending messages to queued and hydrates local conversations even when offline at startup', async () => {
    store.commit('SET_AUTH_SESSION', {
      user: {
        id: TEST_USER_ID,
        username: 'offline_boot_user',
        nickname: 'OfflineBoot',
        avatar_url: '',
        bio: '',
        hide_online: false,
        hide_read_receipt: false,
        allow_search_by_username: true,
        created_at: new Date().toISOString()
      },
      tokens: {
        access_token: 'tok-access-1',
        refresh_token: 'tok-refresh-1',
        expires_in: 1800
      }
    });

    const convDAO = getConversationDAO(TEST_USER_ID);
    const msgDAO = getMessageDAO(TEST_USER_ID);

    await convDAO.touchWithMessage({
      peerId: 501,
      peerUsername: 'peer_501',
      peerNickname: 'Peer 501',
      preview: 'Cached offline preview',
      timestamp: 1000,
      incrementUnread: false
    });

    const strandedSending: LocalMessage = {
      id: 'stranded-sending-1',
      serverMsgId: '',
      peerId: 501,
      senderId: TEST_USER_ID,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'Interrupted before ACK',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      },
      status: 'sending',
      pendingEnvelope: {
        envelopeType: 2,
        ciphertext: 'UmF0Y2hldENpcGhlcnRleHRfcHJlc2VydmVk'
      },
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt: 1005
    };
    await msgDAO.put(strandedSending);

    // Simulate complete offline failure on GET /contacts
    vi.spyOn(httpClient, 'get').mockRejectedValue(new Error('Network Offline'));

    await expect(store.dispatch('loadWorkspaceData')).resolves.toBeUndefined();

    // Local conversations MUST still be hydrated immediately
    expect(store.state.conversations.length).toBe(1);
    expect(store.state.conversations[0].peerId).toBe(501);

    // Stranded 'sending' message MUST be recovered into FIFO 'queued' with its ratchet pendingEnvelope preserved
    const recovered = await msgDAO.getById('stranded-sending-1');
    expect(recovered?.status).toBe('queued');
    expect(recovered?.pendingEnvelope?.ciphertext).toBe('UmF0Y2hldENpcGhlcnRleHRfcHJlc2VydmVk');
  });

  it('scrubs plaintext sidebar preview and pendingEnvelope on revoke even when followed by system warnings', async () => {
    store.commit('SET_AUTH_SESSION', {
      user: {
        id: TEST_USER_ID,
        username: 'revoke_user',
        nickname: 'RevokeUser',
        avatar_url: '',
        bio: '',
        hide_online: false,
        hide_read_receipt: false,
        allow_search_by_username: true,
        created_at: new Date().toISOString()
      },
      tokens: {
        access_token: 'tok-access-2',
        refresh_token: 'tok-refresh-2',
        expires_in: 1800
      }
    });

    const convDAO = getConversationDAO(TEST_USER_ID);
    const msgDAO = getMessageDAO(TEST_USER_ID);
    vi.spyOn(chatWSClient, 'sendRevoke').mockReturnValue(true);
    const cancelSpy = vi.spyOn(chatWSClient, 'cancelPendingSend');

    const secretMsg: LocalMessage = {
      id: 'secret-out-1',
      serverMsgId: 'srv-sec-1',
      peerId: 602,
      senderId: TEST_USER_ID,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'TOP_SECRET_PASSPHRASE_9912',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      },
      status: 'sending',
      pendingEnvelope: {
        envelopeType: 2,
        ciphertext: 'U2VjcmV0Q2lwaGVydGV4dA=='
      },
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt: 2000
    };
    await msgDAO.put(secretMsg);
    await convDAO.touchWithMessage({
      peerId: 602,
      peerUsername: 'peer_602',
      peerNickname: 'Peer 602',
      preview: 'TOP_SECRET_PASSPHRASE_9912',
      timestamp: 2000,
      incrementUnread: false
    });

    // Insert a subsequent system warning (e.g. burn timer update) AFTER the secret message
    await store.dispatch('insertSystemWarning', {
      peerId: 602,
      text: 'System notice after secret message'
    });

    // Revoke the secret message
    await store.dispatch('revokeMessage', secretMsg);

    expect(cancelSpy).toHaveBeenCalledWith('secret-out-1');
    const storedAfter = await msgDAO.getById('secret-out-1');
    expect(storedAfter?.status).toBe('revoked');
    expect(storedAfter?.pendingEnvelope).toBeNull();
    expect(storedAfter?.plaintextPayload.text).toBe('');

    const convAfter = await convDAO.getByPeerId(602);
    expect(convAfter?.lastMsgPreview).not.toContain('TOP_SECRET_PASSPHRASE_9912');
    expect(convAfter?.lastMsgPreview.length).toBeGreaterThan(0);
  });

  it('sanitizes history backups to strip pendingEnvelope and prevent ghost auto-sending of archived queued drafts', async () => {
    const sameAccountSrcDb = getChatLocalDB(EXPORT_SRC_USER_ID);

    await sameAccountSrcDb.conversations.put({
      peerId: 707,
      peerUsername: 'peer_707',
      peerNickname: 'Peer 707',
      peerAvatar: '',
      lastMsgPreview: 'Unsent queued draft',
      lastMsgAt: 5000,
      unreadCount: 0,
      pinned: false,
      muted: false,
      burnTtlSeconds: 0
    });

    await sameAccountSrcDb.messages.put({
      id: 'archived-queued-msg',
      serverMsgId: '',
      peerId: 707,
      senderId: EXPORT_SRC_USER_ID,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'Old unsent draft from 6 months ago',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      },
      status: 'queued',
      pendingEnvelope: {
        envelopeType: 2,
        ciphertext: 'U3RhbGVSYXRjaGV0RW52ZWxvcGU='
      },
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt: 5000
    });

    const exported = await exportEncryptedHistoryBackup(
      sameAccountSrcDb,
      EXPORT_SRC_USER_ID,
      'BackupPassphrase!2026',
      { iterations: 1000 }
    );

    // Wipe DB and re-import archive into fresh instance for same userId
    await sameAccountSrcDb.messages.clear();
    await sameAccountSrcDb.conversations.clear();

    const imported = await importEncryptedHistoryBackup(
      sameAccountSrcDb,
      EXPORT_SRC_USER_ID,
      exported.backup,
      'BackupPassphrase!2026'
    );
    expect(imported.restoredMessages).toBe(1);

    const restoredDao = getMessageDAO(EXPORT_SRC_USER_ID);
    const restoredMsg = await restoredDao.getById('archived-queued-msg');
    expect(restoredMsg?.status).toBe('failed');
    expect(restoredMsg?.pendingEnvelope).toBeNull();
    expect(await restoredDao.listQueuedOutgoing()).toEqual([]);
  });

  it('rotates session tokens seamlessly on password change and cancels pending queue on removeContact', async () => {
    store.commit('SET_AUTH_SESSION', {
      user: {
        id: TEST_USER_ID,
        username: 'rot_user',
        nickname: 'RotUser',
        avatar_url: '',
        bio: '',
        hide_online: false,
        hide_read_receipt: false,
        allow_search_by_username: true,
        created_at: new Date().toISOString()
      },
      tokens: {
        access_token: 'old-v1-access',
        refresh_token: 'old-v1-refresh',
        expires_in: 1800
      }
    });

    const reconnectSpy = vi.spyOn(chatWSClient, 'reconnectWithFreshToken').mockImplementation(() => {});
    await store.dispatch('rotateSessionTokens', {
      access_token: 'new-v2-access',
      refresh_token: 'new-v2-refresh',
      expires_in: 1800
    });

    expect(store.state.accessToken).toBe('new-v2-access');
    expect(tokenStorage.getAccessToken()).toBe('new-v2-access');
    expect(tokenStorage.getRefreshToken()).toBe('new-v2-refresh');
    expect(reconnectSpy).toHaveBeenCalledTimes(1);

    // Queue an outgoing message for peer 808, then removeContact(808) -> queued message cancelled
    const msgDAO = getMessageDAO(TEST_USER_ID);
    await msgDAO.put({
      id: 'queued-removed-peer',
      serverMsgId: '',
      peerId: 808,
      senderId: TEST_USER_ID,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'Do not X3DH after contact removal',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      },
      status: 'queued',
      pendingEnvelope: {
        envelopeType: 1,
        ciphertext: 'UHJlS2V5Q2lwaGVy'
      },
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt: 8000
    });

    vi.spyOn(httpClient, 'delete').mockResolvedValue({ data: { code: 0, data: null } });
    await store.dispatch('removeContact', 808);

    const afterRemoval = await msgDAO.getById('queued-removed-peer');
    expect(afterRemoval?.status).toBe('failed');
    expect(afterRemoval?.pendingEnvelope).toBeNull();
    expect(await msgDAO.listQueuedOutgoing()).toEqual([]);
  });
});
