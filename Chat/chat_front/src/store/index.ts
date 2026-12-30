import axios from 'axios';
import { createStore, type Commit } from 'vuex';
import { getServerUrl, resetServerUrl, setServerUrl } from '@/config';
import { extractApiErrorMessage, tokenStorage } from '@/api/http';
import { loginAccount, registerAccount } from '@/api/auth';
import {
  deleteMyAccount,
  fetchMyProfile,
  updateMyProfile,
  uploadMyAvatar
} from '@/api/user';
import {
  addContact,
  createFriendRequest,
  deleteContact,
  fetchContacts,
  fetchFriendRequests,
  respondFriendRequest,
  updateContactStatus
} from '@/api/contact';
import { ElMessage } from 'element-plus';
import { closeAllLocalDBs, deleteChatLocalDB, getChatLocalDB } from '@/db/index';
import { getConversationDAO } from '@/db/conversationDao';
import { getMessageDAO, type SharedMediaCategory } from '@/db/messageDao';
import {
  activateSignalCryptoForUser,
  getActiveSignalProvider,
  getCryptoProvider,
  resetCryptoProvider
} from '@/crypto/index';
import {
  decryptMediaBytes,
  encryptMediaBytes,
  extractVideoPosterAndDuration,
  formatAudioDuration,
  isImageMime,
  isVideoMime,
  prepareFileForEncryption
} from '@/crypto/mediaCrypto';
import {
  downloadEncryptedBlob,
  requestPresignDownload,
  requestPresignUpload,
  uploadEncryptedBlob
} from '@/api/media';
import {
  revokeAllMediaObjectUrls,
  revokeMediaObjectUrl
} from '@/utils/mediaUrlRegistry';
import {
  chatWSClient,
  createClientMsgId,
  type WSServerErrorPayload
} from '@/ws/wsClient';
import { resolveRecordedVoiceExtension } from '@/composables/useVoiceRecorder';
import { computeLocalBurnAt, formatBurnDuration } from '@/composables/useBurnTimer';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { canMarkConversationAsRead } from '@/utils/readVisibility';
import { i18n } from '@/i18n/index';
import {
  clearAllContactRemarks,
  getContactRemark,
  loadAllContactRemarks,
  setContactRemark
} from '@/utils/contactRemark';
import { triggerIncomingPrivacyAlert } from '@/utils/notification';
import { disableZeroKnowledgeWebPush } from '@/utils/webPush';
import {
  buildCryptoProof,
  markMessageAnimating,
  triggerMediaShimmer
} from '@/utils/visualTrust';
import type {
  AuthResponse,
  LoginPayload,
  RegisterPayload,
  TokenPair,
  UpdateProfilePayload,
  UserProfile
} from '@/types/auth';
import {
  CONTACT_STATUS_BLOCKED,
  CONTACT_STATUS_NORMAL,
  FRIEND_REQUEST_STATUS_PENDING,
  type AddContactPayload,
  type ContactItem,
  type ContactStatus,
  type CreateFriendRequestPayload,
  type CreateFriendRequestResponse,
  type FriendRequestItem,
  type LocalConversation,
  type RespondFriendRequestResponse
} from '@/types/contact';
import type {
  ContactAcceptedEventPayload,
  ContactRequestEventPayload,
  LocalMessage,
  MessagePlaintext,
  MsgAckPayload,
  MsgDeliverPayload,
  MsgReadPayload,
  MsgRevokePayload,
  PeerPresence,
  PendingEncryptedEnvelope,
  TypingPayload,
  WSConnectionState
} from '@/types/message';
import {
  initWebRTCCallSingleton,
  useWebRTCCall
} from '@/composables/useWebRTCCall';
import { logger } from '@/utils/logger';

export interface RootState {
  serverUrl: string;
  user: UserProfile | null;
  accessToken: string | null;
  initialized: boolean;
  cryptoReady: boolean;
  deviceKeyConflictOpen: boolean;
  deviceKeyConflictFingerprint: string;
  justRegisteredUserId: number | null;
  contacts: ContactItem[];
  incomingFriendRequests: FriendRequestItem[];
  outgoingFriendRequests: FriendRequestItem[];
  conversations: LocalConversation[];
  activePeerId: number | null;
  jumpToMessageId: string | null;
  wsState: WSConnectionState;
  messagesByPeer: Record<number, LocalMessage[]>;
  hasMoreHistoryByPeer: Record<number, boolean>;
  firstUnreadMsgIdByPeer: Record<number, string | null>;
  typingByPeer: Record<number, boolean>;
  presenceByPeer: Record<number, PeerPresence>;
}

const DEFAULT_PAGE_SIZE = 50;
const MAX_CONNECTED_TIMEOUT_RETRIES = 2;
const typingClearTimers = new Map<number, ReturnType<typeof setTimeout>>();
const sendTimeoutRetryCounts = new Map<string, number>();
const sendTimeoutTimers = new Map<string, ReturnType<typeof setTimeout>>();
let flushQueueInFlight: Promise<void> | null = null;
let flushQueuePendingRerun = false;
let remoteContactsLoaded = false;

function cancelMessageRetryTracking(clientMsgId: string): void {
  sendTimeoutRetryCounts.delete(clientMsgId);
  const timer = sendTimeoutTimers.get(clientMsgId);
  if (timer) {
    clearTimeout(timer);
    sendTimeoutTimers.delete(clientMsgId);
  }
  chatWSClient.cancelPendingSend(clientMsgId);
}

async function terminateActiveCallWithPeer(peerId: number): Promise<void> {
  const callEngine = useWebRTCCall();
  if (
    callEngine.session.peerId === peerId &&
    callEngine.session.state !== 'idle' &&
    callEngine.session.state !== 'ended'
  ) {
    if (callEngine.session.state === 'incoming') {
      await callEngine.declineIncomingCall();
    } else {
      await callEngine.hangupCall();
    }
  }
}

function clearSendTimeoutTracking(): void {
  for (const timer of sendTimeoutTimers.values()) {
    clearTimeout(timer);
  }
  sendTimeoutTimers.clear();
  sendTimeoutRetryCounts.clear();
}

function isOfflineOrNetworkEncryptError(err: unknown, wsState: WSConnectionState): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (axios.isAxiosError(err) && !err.response) {
    return true;
  }
  if (wsState !== 'connected' && err instanceof Error && /network|offline|timeout|无法连接/i.test(err.message)) {
    return true;
  }
  return false;
}

function tr(key: string, params?: Record<string, unknown>): string {
  const fn = i18n.global.t as (k: string, p?: Record<string, unknown>) => string;
  return params ? fn(key, params) : fn(key);
}

function localizedBurnDuration(seconds: number): string {
  switch (seconds) {
    case 0:
      return tr('burn.offShort');
    case 3:
      return tr('burn.s3Short');
    case 5:
      return tr('burn.s5Short');
    case 10:
      return tr('burn.s10Short');
    case 30:
      return tr('burn.s30Short');
    case 60:
      return tr('burn.m1Short');
    case 3600:
      return tr('burn.h1Short');
    case 86400:
      return tr('burn.h24Short');
    default:
      return formatBurnDuration(seconds);
  }
}

function buildPreview(payload: MessagePlaintext): string {
  if (payload.type === 'image') {
    const base = payload.view_once ? tr('system.previewViewOnceImage') : tr('system.previewImage');
    const cap = payload.text.replace(/\s+/g, ' ').trim().slice(0, 48);
    return cap ? `${base} ${cap}` : base;
  }
  if (payload.type === 'video') {
    const base = tr('system.previewVideo');
    const cap = payload.text.replace(/\s+/g, ' ').trim().slice(0, 48);
    return cap ? `${base} ${cap}` : base;
  }
  if (payload.type === 'audio') {
    const dur = formatAudioDuration(payload.media?.duration_sec ?? 0);
    return tr('system.previewVoice', { duration: dur });
  }
  if (payload.type === 'file') {
    return tr('system.previewFile', { name: payload.media?.name || '' }).trim();
  }
  return payload.text.replace(/\s+/g, ' ').trim().slice(0, 60);
}

let isSyncingActiveReadState = false;

function isViewportReadableForReadReceipt(): boolean {
  const { isLocked } = usePrivacyGuard(false);
  return canMarkConversationAsRead(isLocked.value);
}

async function syncConversationRemarks(userId: number): Promise<LocalConversation[]> {
  const dao = getConversationDAO(userId);
  const storedMap = loadAllContactRemarks(userId);
  const list = await dao.listSorted();
  for (const conv of list) {
    const mapRemark = storedMap[conv.peerId] ?? '';
    const convRemark = (conv.remark ?? '').trim();
    if (convRemark && !mapRemark) {
      setContactRemark(userId, conv.peerId, convRemark);
    } else if (mapRemark && convRemark !== mapRemark) {
      await dao.setRemark(conv.peerId, mapRemark);
      conv.remark = mapRemark;
    }
  }
  return list;
}

/**
 * Refreshes a peer's in-memory message slice while strictly preserving the 50-item pagination window.
 * Pass `extraSlot = 1` when inserting a newly created message so the top visible row isn't evicted.
 */
async function refreshPeerMessageWindow(
  commit: Commit,
  state: RootState,
  userId: number,
  peerId: number,
  extraSlot = 0
): Promise<LocalMessage[]> {
  const existingLen = state.messagesByPeer[peerId]?.length ?? 0;
  const windowSize = Math.max(DEFAULT_PAGE_SIZE, existingLen + extraSlot);
  const msgDAO = getMessageDAO(userId);
  const page = await msgDAO.listByPeerLatest(peerId, windowSize);
  commit('SET_PEER_MESSAGES', { peerId, messages: page.messages });
  commit('SET_PEER_HAS_MORE_HISTORY', { peerId, hasMore: page.hasMore });
  return page.messages;
}

export const store = createStore<RootState>({
  state(): RootState {
    return {
      serverUrl: getServerUrl(),
      user: null,
      accessToken: tokenStorage.getAccessToken(),
      initialized: false,
      cryptoReady: false,
      deviceKeyConflictOpen: false,
      deviceKeyConflictFingerprint: '',
      justRegisteredUserId: null,
      contacts: [],
      incomingFriendRequests: [],
      outgoingFriendRequests: [],
      conversations: [],
      activePeerId: null,
      jumpToMessageId: null,
      wsState: 'disconnected',
      messagesByPeer: {},
      hasMoreHistoryByPeer: {},
      firstUnreadMsgIdByPeer: {},
      typingByPeer: {},
      presenceByPeer: {}
    };
  },
  getters: {
    isAuthenticated(state): boolean {
      return Boolean(state.accessToken && state.user);
    },
    currentUser(state): UserProfile | null {
      return state.user;
    },
    activeConversation(state): LocalConversation | null {
      if (state.activePeerId === null) return null;
      return state.conversations.find((c) => c.peerId === state.activePeerId) ?? null;
    },
    peerRemark:
      (state) =>
      (peerId: number): string => {
        const conv = state.conversations.find((c) => c.peerId === peerId);
        if (conv?.remark) return conv.remark;
        return getContactRemark(state.user?.id, peerId);
      },
    activeMessages(state): LocalMessage[] {
      if (state.activePeerId === null) return [];
      return state.messagesByPeer[state.activePeerId] ?? [];
    },
    activeHasMoreHistory(state): boolean {
      if (state.activePeerId === null) return false;
      return Boolean(state.hasMoreHistoryByPeer[state.activePeerId]);
    },
    activeFirstUnreadMsgId(state): string | null {
      if (state.activePeerId === null) return null;
      return state.firstUnreadMsgIdByPeer[state.activePeerId] ?? null;
    },
    isActiveSavedMessages(state): boolean {
      return state.user !== null && state.activePeerId === state.user.id;
    },
    pendingIncomingRequestCount(state): number {
      return state.incomingFriendRequests.filter(
        (r) => r.status === FRIEND_REQUEST_STATUS_PENDING
      ).length;
    },
    isPeerBlocked:
      (state) =>
      (peerId: number): boolean => {
        const contact = state.contacts.find((c) => c.peer_id === peerId);
        return contact?.status === CONTACT_STATUS_BLOCKED;
      },
    contactByPeerId:
      (state) =>
      (peerId: number): ContactItem | undefined => {
        return state.contacts.find((c) => c.peer_id === peerId);
      },
    isPeerTyping:
      (state) =>
      (peerId: number): boolean => {
        return Boolean(state.typingByPeer[peerId]);
      },
    peerPresence:
      (state) =>
      (peerId: number): PeerPresence | undefined => {
        return state.presenceByPeer[peerId];
      }
  },
  mutations: {
    SET_SERVER_URL(state, url: string) {
      state.serverUrl = url;
    },
    SET_AUTH_SESSION(state, payload: AuthResponse) {
      state.user = payload.user;
      state.accessToken = payload.tokens.access_token;
      tokenStorage.setTokens(payload.tokens);
    },
    SET_TOKENS(state, tokens: TokenPair) {
      state.accessToken = tokens.access_token;
      tokenStorage.setTokens(tokens);
    },
    SET_USER(state, user: UserProfile | null) {
      state.user = user;
    },
    CLEAR_SESSION(state) {
      state.user = null;
      state.accessToken = null;
      state.cryptoReady = false;
      state.deviceKeyConflictOpen = false;
      state.deviceKeyConflictFingerprint = '';
      state.justRegisteredUserId = null;
      state.contacts = [];
      state.incomingFriendRequests = [];
      state.outgoingFriendRequests = [];
      state.conversations = [];
      state.activePeerId = null;
      state.jumpToMessageId = null;
      state.messagesByPeer = {};
      state.hasMoreHistoryByPeer = {};
      state.firstUnreadMsgIdByPeer = {};
      state.typingByPeer = {};
      state.presenceByPeer = {};
      state.wsState = 'disconnected';
      remoteContactsLoaded = false;
      tokenStorage.clearTokens();
    },
    SET_INITIALIZED(state, value: boolean) {
      state.initialized = value;
    },
    SET_CRYPTO_READY(state, ready: boolean) {
      state.cryptoReady = ready;
    },
    SET_DEVICE_KEY_CONFLICT(state, payload: { open: boolean; fingerprint?: string }) {
      state.deviceKeyConflictOpen = payload.open;
      state.deviceKeyConflictFingerprint = payload.fingerprint ?? '';
    },
    SET_JUST_REGISTERED_USER_ID(state, userId: number | null) {
      state.justRegisteredUserId = userId;
    },
    SET_CONTACTS(state, contacts: ContactItem[]) {
      state.contacts = contacts;
    },
    SET_FRIEND_REQUESTS(
      state,
      payload: { incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }
    ) {
      state.incomingFriendRequests = payload.incoming;
      state.outgoingFriendRequests = payload.outgoing;
    },
    SET_CONVERSATIONS(state, conversations: LocalConversation[]) {
      state.conversations = conversations;
    },
    SET_ACTIVE_PEER_ID(state, peerId: number | null) {
      state.activePeerId = peerId;
    },
    SET_JUMP_TO_MESSAGE_ID(state, msgId: string | null) {
      state.jumpToMessageId = msgId;
    },
    SET_WS_STATE(state, wsState: WSConnectionState) {
      state.wsState = wsState;
    },
    SET_PEER_MESSAGES(state, payload: { peerId: number; messages: LocalMessage[] }) {
      state.messagesByPeer = {
        ...state.messagesByPeer,
        [payload.peerId]: payload.messages
      };
    },
    SET_PEER_HAS_MORE_HISTORY(state, payload: { peerId: number; hasMore: boolean }) {
      state.hasMoreHistoryByPeer = {
        ...state.hasMoreHistoryByPeer,
        [payload.peerId]: payload.hasMore
      };
    },
    SET_FIRST_UNREAD_MSG_ID(state, payload: { peerId: number; msgId: string | null }) {
      state.firstUnreadMsgIdByPeer = {
        ...state.firstUnreadMsgIdByPeer,
        [payload.peerId]: payload.msgId
      };
    },
    CLEAR_ALL_MESSAGES(state) {
      state.messagesByPeer = {};
      state.hasMoreHistoryByPeer = {};
      state.firstUnreadMsgIdByPeer = {};
    },
    SET_PEER_TYPING(state, payload: { peerId: number; isTyping: boolean }) {
      state.typingByPeer = {
        ...state.typingByPeer,
        [payload.peerId]: payload.isTyping
      };
    },
    SET_PEER_PRESENCE(state, presence: PeerPresence) {
      state.presenceByPeer = {
        ...state.presenceByPeer,
        [presence.user_id]: presence
      };
    }
  },
  actions: {
    updateServerUrl({ commit, state }, rawUrl: string): string {
      const normalized = setServerUrl(rawUrl);
      if (normalized !== state.serverUrl) {
        closeAllLocalDBs();
        resetCryptoProvider();
      }
      commit('SET_SERVER_URL', normalized);
      logger.info('store', 'update_server_url', '已更新服务器地址', { server_url: normalized });
      return normalized;
    },
    restoreDefaultServerUrl({ commit, state }): string {
      const def = resetServerUrl();
      if (def !== state.serverUrl) {
        closeAllLocalDBs();
        resetCryptoProvider();
      }
      commit('SET_SERVER_URL', def);
      return def;
    },
    async register({ commit }, payload: RegisterPayload): Promise<UserProfile> {
      const res = await registerAccount(payload);
      commit('SET_AUTH_SESSION', res);
      commit('SET_JUST_REGISTERED_USER_ID', res.user.id);
      logger.info('store', 'register', '账号注册并登录成功', { user_id: res.user.id });
      return res.user;
    },
    async login({ commit }, payload: LoginPayload): Promise<UserProfile> {
      const res = await loginAccount(payload);
      commit('SET_AUTH_SESSION', res);
      logger.info('store', 'login', '账号登录成功', { user_id: res.user.id });
      return res.user;
    },
    rotateSessionTokens({ commit }, tokens: TokenPair): void {
      if (!tokens?.access_token || !tokens?.refresh_token) return;
      commit('SET_TOKENS', tokens);
      chatWSClient.reconnectWithFreshToken();
      logger.info('store', 'rotate_tokens', '已切换至新版本会话令牌并重连实时通道');
    },
    async restoreSession({ commit, dispatch, state }): Promise<boolean> {
      const hasToken = Boolean(state.accessToken || tokenStorage.getRefreshToken());
      if (!hasToken) {
        commit('SET_INITIALIZED', true);
        return false;
      }
      try {
        const profile = await fetchMyProfile();
        commit('SET_USER', profile);
        commit('SET_INITIALIZED', true);
        return true;
      } catch (err) {
        const status =
          err && typeof err === 'object'
            ? (err as { response?: { status?: number } }).response?.status
            : undefined;
        if (status === 401 || status === 403) {
          logger.warn('store', 'restore_session', '登录凭证已失效，已安全清理本地会话', { status }, err);
          await dispatch('cleanupSessionRuntime');
        } else {
          logger.warn(
            'store',
            'restore_session',
            '恢复会话时遇到网络或服务异常，已保留本地令牌以便重试',
            { status },
            err
          );
          ElMessage.warning(tr('auth.restoreSessionNetworkError'));
        }
        commit('SET_INITIALIZED', true);
        return false;
      }
    },
    async updateProfile({ commit, state }, payload: UpdateProfilePayload): Promise<UserProfile> {
      const updated = await updateMyProfile(payload);
      commit('SET_USER', updated);
      if (state.user) {
        const convDAO = getConversationDAO(state.user.id);
        await convDAO.syncExistingPeerProfiles([
          {
            peer_id: updated.id,
            username: updated.username,
            nickname: updated.nickname || updated.username,
            avatar_url: updated.avatar_url || '',
            bio: updated.bio || '',
            status: CONTACT_STATUS_NORMAL,
            created_at: updated.created_at
          }
        ]);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      }
      logger.info('store', 'update_profile', '个人资料更新成功', { user_id: updated.id });
      return updated;
    },
    async uploadAvatar(
      { commit, state },
      payload: { blob: Blob; filename: string }
    ): Promise<UserProfile> {
      const updated = await uploadMyAvatar(payload.blob, payload.filename);
      commit('SET_USER', updated);
      if (state.user) {
        const convDAO = getConversationDAO(state.user.id);
        await convDAO.syncExistingPeerProfiles([
          {
            peer_id: updated.id,
            username: updated.username,
            nickname: updated.nickname || updated.username,
            avatar_url: updated.avatar_url || '',
            bio: updated.bio || '',
            status: CONTACT_STATUS_NORMAL,
            created_at: updated.created_at
          }
        ]);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      }
      logger.info('store', 'upload_avatar', '个人头像上传成功', { user_id: updated.id });
      return updated;
    },
    async initCryptoKeys({ commit, dispatch, state }): Promise<void> {
      const me = state.user;
      if (!me) return;
      const wasJustRegistered = state.justRegisteredUserId === me.id;
      if (wasJustRegistered) {
        commit('SET_JUST_REGISTERED_USER_ID', null);
      }

      const provider = activateSignalCryptoForUser(me.id, (peerId) => {
        void (async () => {
          const convDAO = getConversationDAO(me.id);
          await convDAO.setSafetyVerifiedDigits(peerId, null);
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
          await dispatch('insertSystemWarning', {
            peerId,
            text: tr('system.identityChanged')
          });
        })();
      });

      if (!wasJustRegistered) {
        const hasLocal = await provider.hasLocalIdentity();
        if (!hasLocal) {
          const serverBundle = await provider.probeExistingServerBundle();
          if (serverBundle && serverBundle.identity_pub_key) {
            const fp =
              serverBundle.identity_pub_key.length > 18
                ? `${serverBundle.identity_pub_key.slice(0, 10)}…${serverBundle.identity_pub_key.slice(-6)}`
                : serverBundle.identity_pub_key;
            commit('SET_CRYPTO_READY', false);
            commit('SET_DEVICE_KEY_CONFLICT', { open: true, fingerprint: fp });
            logger.warn(
              'crypto',
              'device_key_conflict',
              '检测到服务端已存在旧设备公钥包且本机无私钥，等待用户确认导入备份或重置密钥',
              { user_id: me.id }
            );
            return;
          }
        }
      }

      await provider.ensureInitialized();
      commit('SET_DEVICE_KEY_CONFLICT', { open: false });
      commit('SET_CRYPTO_READY', true);
      void dispatch('flushQueuedMessages');
    },
    async confirmOverwriteDeviceKeys({ commit, dispatch, state }): Promise<void> {
      const me = state.user;
      if (!me) return;
      const provider = activateSignalCryptoForUser(me.id, (peerId) => {
        void (async () => {
          const convDAO = getConversationDAO(me.id);
          await convDAO.setSafetyVerifiedDigits(peerId, null);
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
          await dispatch('insertSystemWarning', {
            peerId,
            text: tr('system.identityChanged')
          });
        })();
      });
      await provider.forceOverwriteFreshBundle();
      commit('SET_DEVICE_KEY_CONFLICT', { open: false });
      commit('SET_CRYPTO_READY', true);
      await dispatch('flushQueuedMessages');
    },
    async reloadCryptoAfterBackupImport({ commit, dispatch, state }): Promise<void> {
      const me = state.user;
      if (!me) return;
      const provider = activateSignalCryptoForUser(me.id, (peerId) => {
        void (async () => {
          const convDAO = getConversationDAO(me.id);
          await convDAO.setSafetyVerifiedDigits(peerId, null);
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
          await dispatch('insertSystemWarning', {
            peerId,
            text: tr('system.identityChanged')
          });
        })();
      });
      provider.resetInitCache();
      await provider.syncCurrentPublicBundleToServer();
      await provider.ensureInitialized();
      commit('SET_DEVICE_KEY_CONFLICT', { open: false });
      commit('SET_CRYPTO_READY', true);
      await dispatch('flushQueuedMessages');
    },
    async setSafetyVerified(
      { commit, state },
      payload: { peerId: number; digits: string | null }
    ): Promise<void> {
      const me = state.user;
      if (!me) return;
      const convDAO = getConversationDAO(me.id);
      await convDAO.setSafetyVerifiedDigits(payload.peerId, payload.digits);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());
    },
    async insertSystemWarning(
      { commit, state },
      payload: { peerId: number; text: string }
    ): Promise<void> {
      const me = state.user;
      if (!me) return;
      const msgDAO = getMessageDAO(me.id);
      const warningMsg: LocalMessage = {
        id: `sys_${createClientMsgId()}`,
        serverMsgId: '',
        peerId: payload.peerId,
        senderId: 0,
        direction: 'in',
        contentType: 'system',
        plaintextPayload: {
          v: 1,
          type: 'system',
          text: payload.text,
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
        createdAt: Date.now()
      };
      await msgDAO.put(warningMsg);
      await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
      logger.warn('crypto', 'identity_changed', '检测到对方身份公钥变更，已插入安全提示', {
        peer_id: payload.peerId
      });
    },
    connectWebSocket({ commit, dispatch, state }): void {
      if (!state.user) return;
      initWebRTCCallSingleton({
        getCurrentUserId: () => state.user?.id ?? null,
        resolvePeerInfo: (peerId) => {
          const conv = state.conversations.find((c) => c.peerId === peerId);
          const contact = state.contacts.find((c) => c.peer_id === peerId);
          const remark = conv?.remark || getContactRemark(state.user?.id, peerId);
          return {
            peerId,
            peerName:
              remark ||
              conv?.peerNickname ||
              contact?.nickname ||
              conv?.peerUsername ||
              contact?.username ||
              `#${peerId}`,
            peerAvatar: conv?.peerAvatar || contact?.avatar_url || ''
          };
        },
        isPeerMuted: (peerId) => {
          const conv = state.conversations.find((c) => c.peerId === peerId);
          return Boolean(conv?.muted);
        },
        isConnected: () => state.wsState === 'connected',
        recordLocalCallSummary: async (peerId, text) => {
          await dispatch('insertSystemWarning', { peerId, text });
        },
        onNotify: (kind, text) => {
          if (kind === 'error') ElMessage.error(text);
          else if (kind === 'warning') ElMessage.warning(text);
          else ElMessage.info(text);
        }
      });

      chatWSClient.setHandlers({
        onStateChange: (wsState) => {
          commit('SET_WS_STATE', wsState);
          if (wsState === 'connected') {
            sendTimeoutRetryCounts.clear();
            if (state.activePeerId !== null) {
              chatWSClient.queryPresence(state.activePeerId);
            }
            if (!remoteContactsLoaded) {
              void dispatch('syncRemoteContactsIfNeeded');
            }
            void dispatch('flushQueuedMessages');
          }
        },
        onDeliver: (payload) => {
          void dispatch('handleIncomingDeliver', payload);
        },
        onAck: (payload) => {
          void dispatch('handleIncomingAck', payload);
        },
        onRead: (payload) => {
          void dispatch('handleIncomingRead', payload);
        },
        onRevoke: (payload) => {
          void dispatch('handleIncomingRevoke', payload);
        },
        onTyping: (payload) => {
          dispatch('handleIncomingTyping', payload);
        },
        onPresence: (presence) => {
          commit('SET_PEER_PRESENCE', presence);
        },
        onContactRequest: (payload) => {
          void dispatch('handleIncomingContactRequest', payload);
        },
        onContactAccepted: (payload) => {
          void dispatch('handleIncomingContactAccepted', payload);
        },
        onCallSignal: (payload) => {
          void useWebRTCCall().handleWireSignal(payload);
        },
        onCallSignalResult: (payload) => {
          void useWebRTCCall().handleWireSignalResult(payload);
        },
        onSendTimeout: (clientMsgId) => {
          void dispatch('handleMessageSendTimeout', clientMsgId);
        },
        onServerError: (payload) => {
          void dispatch('handleServerError', payload);
        }
      });
      chatWSClient.connect();
    },
    disconnectWebSocket({ commit }): void {
      useWebRTCCall().handleSessionTeardown();
      chatWSClient.disconnect();
      clearSendTimeoutTracking();
      for (const timer of typingClearTimers.values()) {
        clearTimeout(timer);
      }
      typingClearTimers.clear();
      commit('SET_WS_STATE', 'disconnected');
    },
    async loadWorkspaceData({ commit, state }): Promise<void> {
      const userId = state.user?.id;
      if (!userId) return;

      const dao = getConversationDAO(userId);
      const msgDAO = getMessageDAO(userId);

      // 1. Recover any in-flight 'sending' messages interrupted by a page reload into FIFO 'queued',
      // and hydrate local IndexedDB conversations immediately so offline startup always works.
      const recoveredCount = await msgDAO.recoverInterruptedSendingToQueued();
      if (recoveredCount > 0) {
        logger.info('store', 'recover_sending', '已将上次中断的发送中消息恢复至保序待发队列', {
          recovered_count: recoveredCount
        });
      }
      const localConversations = await syncConversationRemarks(userId);
      commit('SET_CONVERSATIONS', localConversations);

      // 2. Sync remote contacts & friend requests gracefully without blocking offline startup.
      try {
        const [contacts, reqList] = await Promise.all([
          fetchContacts(),
          fetchFriendRequests().catch(() => ({ incoming: [], outgoing: [] }))
        ]);
        if (state.user?.id !== userId) return;
        remoteContactsLoaded = true;
        commit('SET_CONTACTS', contacts);
        commit('SET_FRIEND_REQUESTS', reqList);

        await dao.syncExistingPeerProfiles(contacts);
        const refreshedConversations = await syncConversationRemarks(userId);
        commit('SET_CONVERSATIONS', refreshedConversations);
        logger.info('store', 'load_workspace', '已加载联系人、好友申请与本地会话列表', {
          contact_count: contacts.length,
          incoming_requests: reqList.incoming.length,
          conversation_count: refreshedConversations.length
        });
      } catch (err) {
        remoteContactsLoaded = false;
        logger.warn(
          'store',
          'load_workspace_offline',
          '当前网络不可用，已先加载本地加密会话缓存并等待重连同步联系人',
          { conversation_count: localConversations.length },
          err
        );
      }
    },
    async syncRemoteContactsIfNeeded({ commit, state }): Promise<void> {
      const userId = state.user?.id;
      if (!userId || remoteContactsLoaded) return;
      try {
        const [contacts, reqList] = await Promise.all([
          fetchContacts(),
          fetchFriendRequests().catch(() => ({ incoming: [], outgoing: [] }))
        ]);
        if (state.user?.id !== userId) return;
        remoteContactsLoaded = true;
        commit('SET_CONTACTS', contacts);
        commit('SET_FRIEND_REQUESTS', reqList);
        const dao = getConversationDAO(userId);
        await dao.syncExistingPeerProfiles(contacts);
        commit('SET_CONVERSATIONS', await syncConversationRemarks(userId));
      } catch {
        // remain flagged for retry on next online/ws reconnect
      }
    },
    async loadFriendRequests({ commit, state }): Promise<void> {
      if (!state.user?.id) return;
      const reqList = await fetchFriendRequests();
      commit('SET_FRIEND_REQUESTS', reqList);
    },
    async sendFriendRequest(
      { commit, dispatch, state },
      payload: CreateFriendRequestPayload
    ): Promise<CreateFriendRequestResponse> {
      const res = await createFriendRequest(payload);
      await dispatch('loadFriendRequests');

      if (res.auto_accepted && res.contact && state.user?.id) {
        const contacts = await fetchContacts();
        commit('SET_CONTACTS', contacts);
        const dao = getConversationDAO(state.user.id);
        await dao.upsertFromContact(res.contact, true);
        commit('SET_CONVERSATIONS', await dao.listSorted());
        await dispatch('selectConversation', res.contact.peer_id);
      }

      logger.info('store', 'send_friend_request', '已发送好友申请', {
        request_id: res.request.id,
        auto_accepted: res.auto_accepted
      });
      return res;
    },
    async respondToFriendRequest(
      { commit, dispatch, state },
      payload: { requestId: number; action: 'accept' | 'reject' }
    ): Promise<RespondFriendRequestResponse> {
      const res = await respondFriendRequest(payload.requestId, payload.action);
      await dispatch('loadFriendRequests');

      if (payload.action === 'accept' && res.contact && state.user?.id) {
        const contacts = await fetchContacts();
        commit('SET_CONTACTS', contacts);
        const dao = getConversationDAO(state.user.id);
        await dao.upsertFromContact(res.contact, true);
        commit('SET_CONVERSATIONS', await dao.listSorted());
        await dispatch('selectConversation', res.contact.peer_id);
      }

      logger.info('store', 'respond_friend_request', '已处理好友申请', {
        request_id: payload.requestId,
        action: payload.action
      });
      return res;
    },
    async handleIncomingContactRequest(
      { dispatch },
      payload: ContactRequestEventPayload
    ): Promise<void> {
      await dispatch('loadFriendRequests');
      const displayName = payload.nickname || payload.username || `#${payload.from_user_id}`;
      ElMessage.info(tr('sidebar.friendRequestIncomingToast', { name: displayName }));
    },
    async handleIncomingContactAccepted(
      { commit, dispatch, state },
      payload: ContactAcceptedEventPayload
    ): Promise<void> {
      if (!state.user?.id) return;
      const [contacts] = await Promise.all([
        fetchContacts(),
        dispatch('loadFriendRequests')
      ]);
      commit('SET_CONTACTS', contacts);
      const dao = getConversationDAO(state.user.id);
      const acceptedContact = contacts.find((c) => c.peer_id === payload.peer_id);
      if (acceptedContact) {
        await dao.upsertFromContact(acceptedContact, true);
      } else {
        await dao.syncExistingPeerProfiles(contacts);
      }
      commit('SET_CONVERSATIONS', await dao.listSorted());
      const displayName = payload.nickname || payload.username || `#${payload.peer_id}`;
      ElMessage.success(tr('sidebar.friendRequestAcceptedToast', { name: displayName }));
    },
    async loadMessages({ commit, state }, peerId: number): Promise<void> {
      const userId = state.user?.id;
      if (!userId) return;
      const msgDAO = getMessageDAO(userId);
      const page = await msgDAO.listByPeerLatest(peerId, DEFAULT_PAGE_SIZE);
      commit('SET_PEER_MESSAGES', { peerId, messages: page.messages });
      commit('SET_PEER_HAS_MORE_HISTORY', { peerId, hasMore: page.hasMore });
    },
    async loadOlderMessages({ commit, state }, peerId: number): Promise<number> {
      const userId = state.user?.id;
      if (!userId) return 0;
      const current = state.messagesByPeer[peerId] ?? [];
      if (current.length === 0 || !state.hasMoreHistoryByPeer[peerId]) {
        return 0;
      }
      const oldest = current[0];
      const excludeIds = new Set(current.map((m) => m.id));
      const msgDAO = getMessageDAO(userId);
      const older = await msgDAO.listByPeerBefore(peerId, oldest.createdAt, DEFAULT_PAGE_SIZE, excludeIds);
      if (older.messages.length === 0) {
        commit('SET_PEER_HAS_MORE_HISTORY', { peerId, hasMore: false });
        return 0;
      }
      commit('SET_PEER_MESSAGES', {
        peerId,
        messages: [...older.messages, ...current]
      });
      commit('SET_PEER_HAS_MORE_HISTORY', { peerId, hasMore: older.hasMore });
      return older.messages.length;
    },
    async ensureMessageLoaded(
      { commit, state },
      payload: { peerId: number; targetMsgId: string }
    ): Promise<boolean> {
      const userId = state.user?.id;
      if (!userId) return false;
      const current = state.messagesByPeer[payload.peerId] ?? [];
      if (current.some((m) => m.id === payload.targetMsgId || m.serverMsgId === payload.targetMsgId)) {
        return true;
      }
      const msgDAO = getMessageDAO(userId);
      const res = await msgDAO.listByPeerIncludingMessage(
        payload.peerId,
        payload.targetMsgId,
        DEFAULT_PAGE_SIZE
      );
      commit('SET_PEER_MESSAGES', { peerId: payload.peerId, messages: res.messages });
      commit('SET_PEER_HAS_MORE_HISTORY', { peerId: payload.peerId, hasMore: res.hasMore });
      return res.found;
    },
    async saveConversationDraft(
      { commit, state },
      payload: { peerId: number; draftText: string }
    ): Promise<void> {
      const userId = state.user?.id;
      if (!userId) return;
      const convDAO = getConversationDAO(userId);
      await convDAO.setDraftText(payload.peerId, payload.draftText);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());
    },
    async listSharedMedia(
      { state },
      payload: { peerId: number; category: SharedMediaCategory; limit?: number }
    ): Promise<LocalMessage[]> {
      const userId = state.user?.id;
      if (!userId) return [];
      const msgDAO = getMessageDAO(userId);
      return msgDAO.listMediaByPeer(payload.peerId, payload.category, { limit: payload.limit });
    },
    async addContactAndOpen({ commit, dispatch, state }, payload: AddContactPayload): Promise<ContactItem> {
      const userId = state.user?.id;
      const item = await addContact(payload);

      const existsIdx = state.contacts.findIndex((c) => c.peer_id === item.peer_id);
      const nextContacts =
        existsIdx >= 0
          ? state.contacts.map((c, idx) => (idx === existsIdx ? item : c))
          : [item, ...state.contacts];
      commit('SET_CONTACTS', nextContacts);

      const dao = getConversationDAO(userId);
      await dao.upsertFromContact(item, true);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      await dispatch('selectConversation', item.peer_id);

      logger.info('store', 'add_contact', '已添加联系人并打开会话', { peer_id: item.peer_id });
      return item;
    },
    async openConversationForContact({ commit, dispatch, state }, contact: ContactItem): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      await dao.upsertFromContact(contact, false);
      const savedRemark = getContactRemark(state.user?.id, contact.peer_id);
      if (savedRemark) {
        await dao.setRemark(contact.peer_id, savedRemark);
      }
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      await dispatch('selectConversation', contact.peer_id);
    },
    async openSavedMessages({ commit, dispatch, state }): Promise<void> {
      const me = state.user;
      if (!me) return;
      const dao = getConversationDAO(me.id);
      const existing = await dao.getByPeerId(me.id);
      if (!existing) {
        await dao.upsertFromContact(
          {
            peer_id: me.id,
            username: me.username,
            nickname: me.nickname || me.username,
            avatar_url: me.avatar_url || '',
            bio: '',
            status: CONTACT_STATUS_NORMAL,
            created_at: new Date().toISOString()
          },
          true
        );
      }
      commit('SET_CONVERSATIONS', await dao.listSorted());
      await dispatch('selectConversation', me.id);
    },
    async reloadAfterHistoryImport({ commit, dispatch, state }): Promise<void> {
      const me = state.user;
      if (!me) return;
      commit('SET_CONVERSATIONS', await syncConversationRemarks(me.id));
      if (state.activePeerId !== null) {
        await dispatch('loadMessages', state.activePeerId);
      }
    },
    async selectConversation({ commit, dispatch, state }, peerId: number | null): Promise<void> {
      const prevPeerId = state.activePeerId;
      if (prevPeerId !== null && prevPeerId !== peerId) {
        commit('SET_FIRST_UNREAD_MSG_ID', { peerId: prevPeerId, msgId: null });
      }
      const me = state.user;
      const isSaved = me !== null && peerId === me.id;
      const prevUnreadCount =
        peerId !== null && !isSaved
          ? (state.conversations.find((c) => c.peerId === peerId)?.unreadCount ?? 0)
          : 0;

      commit('SET_ACTIVE_PEER_ID', peerId);
      if (peerId !== null) {
        await dispatch('loadMessages', peerId);

        if (state.activePeerId !== peerId) {
          return;
        }

        if (isViewportReadableForReadReceipt()) {
          const dao = getConversationDAO(state.user?.id);
          await dao.setUnreadCount(peerId, 0);
          const sorted = await dao.listSorted();
          commit('SET_CONVERSATIONS', sorted);

          if (prevUnreadCount > 0 && !isSaved) {
            const loaded = state.messagesByPeer[peerId] ?? [];
            const incoming = loaded.filter(
              (m) => m.direction === 'in' && m.contentType !== 'system' && m.status !== 'revoked'
            );
            const firstIdx = Math.max(0, incoming.length - prevUnreadCount);
            const firstUnread = incoming[firstIdx];
            commit('SET_FIRST_UNREAD_MSG_ID', {
              peerId,
              msgId: firstUnread ? firstUnread.id : null
            });
          } else {
            commit('SET_FIRST_UNREAD_MSG_ID', { peerId, msgId: null });
          }

          if (!isSaved) {
            chatWSClient.queryPresence(peerId);
            await dispatch('sendReadReceiptForPeer', peerId);
          }
        } else if (!isSaved) {
          chatWSClient.queryPresence(peerId);
        }
      }
    },
    async syncActiveConversationReadState({ commit, dispatch, state }): Promise<void> {
      const me = state.user;
      const peerId = state.activePeerId;
      if (!me || peerId === null || peerId === me.id) return;
      if (!isViewportReadableForReadReceipt()) return;
      if (isSyncingActiveReadState) return;

      isSyncingActiveReadState = true;
      try {
        const convDAO = getConversationDAO(me.id);
        const activeConv =
          state.conversations.find((c) => c.peerId === peerId) ??
          (await convDAO.getByPeerId(peerId));
        const unreadCount = activeConv?.unreadCount ?? 0;

        const msgDAO = getMessageDAO(me.id);
        const existingMessages = await msgDAO.listByPeer(peerId);
        const hasIncomingToAck = existingMessages.some(
          (m) => m.direction === 'in' && m.contentType !== 'system' && m.status !== 'revoked'
        );
        const hasUnarmedBurn = existingMessages.some(
          (m) =>
            m.direction === 'in' &&
            m.contentType !== 'system' &&
            m.burnTtlSeconds > 0 &&
            m.burnAt === null
        );

        if (unreadCount <= 0 && !hasUnarmedBurn) {
          return;
        }

        if (state.activePeerId !== peerId || !isViewportReadableForReadReceipt()) {
          return;
        }

        if (unreadCount > 0) {
          if (!state.firstUnreadMsgIdByPeer[peerId]) {
            const incoming = existingMessages.filter(
              (m) => m.direction === 'in' && m.contentType !== 'system' && m.status !== 'revoked'
            );
            const firstIdx = Math.max(0, incoming.length - unreadCount);
            const firstUnread = incoming[firstIdx];
            if (firstUnread) {
              commit('SET_FIRST_UNREAD_MSG_ID', { peerId, msgId: firstUnread.id });
            }
          }
          await convDAO.setUnreadCount(peerId, 0);
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
        }

        if (hasIncomingToAck) {
          await dispatch('sendReadReceiptForPeer', peerId);
        }
      } finally {
        isSyncingActiveReadState = false;
      }
    },
    async jumpToSearchResult(
      { commit, dispatch },
      payload: { peerId: number; messageId: string }
    ): Promise<void> {
      await dispatch('selectConversation', payload.peerId);
      await dispatch('ensureMessageLoaded', {
        peerId: payload.peerId,
        targetMsgId: payload.messageId
      });
      commit('SET_JUMP_TO_MESSAGE_ID', payload.messageId);
    },
    async toggleMessageReaction(
      { commit, state },
      payload: { message: LocalMessage; emoji: string }
    ): Promise<LocalMessage | null> {
      const me = state.user;
      if (!me) return null;
      const { message, emoji } = payload;
      const existingUsers = message.reactions?.[emoji] ?? [];
      const action: 'add' | 'remove' = existingUsers.includes(me.id) ? 'remove' : 'add';

      const msgDAO = getMessageDAO(me.id);
      const updated = await msgDAO.applyMessageReaction(message.id, emoji, me.id, action, message.peerId);
      if (!updated) return null;

      await refreshPeerMessageWindow(commit, state, me.id, message.peerId, 0);

      if (message.peerId === me.id) {
        return updated;
      }

      const controlPayload: MessagePlaintext = {
        v: 1,
        type: 'reaction',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        reaction: {
          target_msg_id: message.id,
          emoji,
          action
        }
      };
      try {
        const encrypted = await getCryptoProvider().encrypt(message.peerId, controlPayload);
        const sent = chatWSClient.sendMessage({
          client_msg_id: `react_${createClientMsgId()}`,
          to_user_id: message.peerId,
          envelope_type: encrypted.envelopeType,
          ciphertext: encrypted.ciphertext
        });
        if (!sent) {
          ElMessage.warning(tr('chat.reactionSyncFailed'));
        }
      } catch (err) {
        logger.warn(
          'chat',
          'reaction',
          '发送端对端加密表情回应失败',
          { peer_id: message.peerId, target_msg_id: message.id },
          err
        );
        ElMessage.error(extractApiErrorMessage(err, tr('chat.reactionSyncFailed')));
      }

      return updated;
    },
    async deleteLocalMessagesBatch(
      { commit, state },
      payload: { peerId: number; messageIds: string[] }
    ): Promise<number> {
      const me = state.user;
      if (!me || payload.messageIds.length === 0) return 0;

      for (const id of payload.messageIds) {
        cancelMessageRetryTracking(id);
        revokeMediaObjectUrl(id);
      }
      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);
      await msgDAO.deleteLocalBatch(payload.messageIds);
      await convDAO.clearPinnedMessageIfMatches(payload.peerId, payload.messageIds);

      const updatedWindow = await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);

      const latestVisible = [...updatedWindow]
        .reverse()
        .find((m) => m.contentType !== 'system' && m.status !== 'revoked');
      const existingConv = await convDAO.getByPeerId(payload.peerId);
      if (existingConv) {
        await convDAO.touchWithMessage({
          peerId: payload.peerId,
          preview: latestVisible ? buildPreview(latestVisible.plaintextPayload) : '',
          timestamp: latestVisible?.createdAt ?? existingConv.lastMsgAt,
          incrementUnread: false
        });
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      }

      logger.info('chat', 'batch_delete', '已批量删除本地消息记录', {
        peer_id: payload.peerId,
        count: payload.messageIds.length
      });
      return payload.messageIds.length;
    },
    async forwardMessagesToContact(
      { dispatch, state },
      payload: { messages: LocalMessage[]; targetPeerId: number }
    ): Promise<{ forwardedCount: number; skippedViewOnceCount: number }> {
      const me = state.user;
      if (!me) return { forwardedCount: 0, skippedViewOnceCount: 0 };

      const ordered = [...payload.messages].sort((a, b) => a.createdAt - b.createdAt);
      let forwardedCount = 0;
      let skippedViewOnceCount = 0;

      for (const msg of ordered) {
        if (msg.status === 'revoked' || msg.contentType === 'system') {
          continue;
        }
        if (msg.isViewOnce) {
          skippedViewOnceCount += 1;
          continue;
        }
        if (msg.contentType === 'text') {
          const text = msg.plaintextPayload.text.trim();
          if (text) {
            await dispatch('sendTextMessage', {
              peerId: payload.targetPeerId,
              text
            });
            forwardedCount += 1;
          }
          continue;
        }
        const media = msg.plaintextPayload.media;
        if (
          (msg.contentType === 'image' ||
            msg.contentType === 'video' ||
            msg.contentType === 'file' ||
            msg.contentType === 'audio') &&
          media
        ) {
          // Secure re-encryption: decrypt source blob client-side, then upload with brand-new random AES-256-GCM key & IV
          const presign = await requestPresignDownload(media.object_key);
          const cipherBuf = await downloadEncryptedBlob(presign.download_url);
          const plainBuf = await decryptMediaBytes(cipherBuf, {
            fileKeyB64: media.file_key_b64,
            ivB64: media.iv_b64,
            expectedSha256Hex: media.sha256
          });
          const plainBlob = new Blob([plainBuf], { type: media.mime || 'application/octet-stream' });

          if (msg.contentType === 'audio') {
            await dispatch('sendVoiceMessage', {
              peerId: payload.targetPeerId,
              blob: plainBlob,
              mime: media.mime || 'audio/webm',
              durationSec: media.duration_sec ?? 1
            });
          } else {
            const rewrappedFile = new File([plainBlob], media.name || 'file.bin', {
              type: media.mime || 'application/octet-stream'
            });
            await dispatch('sendMediaMessage', {
              peerId: payload.targetPeerId,
              file: rewrappedFile,
              caption: msg.plaintextPayload.text || '',
              viewOnce: false,
              compressImage: false
            });
          }
          forwardedCount += 1;
        }
      }

      logger.info('chat', 'forward_messages', '已完成端对端加密转发（媒体已使用全新密钥重加密）', {
        target_peer_id: payload.targetPeerId,
        forwarded_count: forwardedCount,
        skipped_view_once: skippedViewOnceCount
      });
      return { forwardedCount, skippedViewOnceCount };
    },
    async searchLocalMessages(
      { state },
      payload: { query: string; peerId?: number; limit?: number }
    ): Promise<LocalMessage[]> {
      const me = state.user;
      if (!me) return [];
      const msgDAO = getMessageDAO(me.id);
      return msgDAO.searchMessages(payload.query, {
        peerId: payload.peerId,
        limit: payload.limit
      });
    },
    async editTextMessage(
      { commit, state },
      payload: { message: LocalMessage; newText: string }
    ): Promise<LocalMessage | null> {
      const me = state.user;
      if (!me) return null;
      const { message } = payload;
      if (message.direction !== 'out' || message.contentType !== 'text' || message.status === 'revoked') {
        return null;
      }
      const trimmed = payload.newText.trim();
      if (trimmed.length === 0 || trimmed.length > 4000) {
        return null;
      }

      const editedAt = Date.now();
      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);
      const updated = await msgDAO.editMessageText(message.id, trimmed, editedAt, me.id);
      if (!updated) return null;

      const updatedList = await refreshPeerMessageWindow(commit, state, me.id, message.peerId, 0);

      const editedPreview = buildPreview(updated.plaintextPayload);
      const pinnedUpdated = await convDAO.updatePinnedPreviewIfMatches(
        message.peerId,
        updated.id,
        editedPreview
      );

      const latestVisible = [...updatedList]
        .reverse()
        .find((m) => m.contentType !== 'system' && m.status !== 'revoked');
      if (latestVisible && latestVisible.id === updated.id) {
        await convDAO.touchWithMessage({
          peerId: message.peerId,
          preview: editedPreview,
          timestamp: updated.createdAt,
          incrementUnread: false
        });
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      } else if (pinnedUpdated) {
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      }

      if (message.peerId === me.id) {
        logger.info('chat', 'edit_message', '已编辑本地收藏夹文本消息', {
          peer_id: message.peerId,
          target_msg_id: message.id
        });
        return updated;
      }

      const editControlPayload: MessagePlaintext = {
        v: 1,
        type: 'edit',
        text: trimmed,
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        edit_target_id: message.id
      };
      try {
        const encrypted = await getCryptoProvider().encrypt(message.peerId, editControlPayload);
        const sent = chatWSClient.sendMessage({
          client_msg_id: `edit_${createClientMsgId()}`,
          to_user_id: message.peerId,
          envelope_type: encrypted.envelopeType,
          ciphertext: encrypted.ciphertext
        });
        if (!sent) {
          ElMessage.warning(tr('chat.editSyncFailed'));
        }
      } catch (err) {
        logger.warn(
          'chat',
          'edit_message',
          '发送端对端加密编辑同步帧失败',
          { peer_id: message.peerId, target_msg_id: message.id },
          err
        );
        ElMessage.error(extractApiErrorMessage(err, tr('chat.editSyncFailed')));
      }

      logger.info('chat', 'edit_message', '已编辑本地文本消息并发送加密同步', {
        peer_id: message.peerId,
        target_msg_id: message.id
      });
      return updated;
    },
    async sendVoiceMessage(
      { commit, state },
      payload: {
        peerId: number;
        blob: Blob;
        mime: string;
        durationSec: number;
        replyToId?: string | null;
        onProgress?: (percent: number) => void;
      }
    ): Promise<LocalMessage | null> {
      const me = state.user;
      if (!me) return null;

      const rawBytes = await payload.blob.arrayBuffer();
      const encryptedMedia = await encryptMediaBytes(rawBytes);

      const presign = await requestPresignUpload(encryptedMedia.ciphertext.byteLength);
      await uploadEncryptedBlob(presign.upload_url, encryptedMedia.ciphertext, payload.onProgress);

      const activeConv = state.conversations.find((c) => c.peerId === payload.peerId);
      const burnTtl = activeConv?.burnTtlSeconds ?? 0;
      const ext = resolveRecordedVoiceExtension(payload.mime);
      const fileName = `voice_${Date.now()}.${ext}`;

      const clientMsgId = createClientMsgId();
      const now = Date.now();
      const plaintext: MessagePlaintext = {
        v: 1,
        type: 'audio',
        text: '',
        reply_to: payload.replyToId ?? null,
        burn_ttl: burnTtl,
        view_once: false,
        media: {
          object_key: presign.object_key,
          file_key_b64: encryptedMedia.fileKeyB64,
          iv_b64: encryptedMedia.ivB64,
          sha256: encryptedMedia.sha256Hex,
          mime: payload.mime || 'audio/webm',
          name: fileName,
          size: rawBytes.byteLength,
          duration_sec: Math.max(1, Math.round(payload.durationSec))
        }
      };

      const isSavedMessages = payload.peerId === me.id;
      const localMsg: LocalMessage = {
        id: clientMsgId,
        serverMsgId: '',
        peerId: payload.peerId,
        senderId: me.id,
        direction: 'out',
        contentType: 'audio',
        plaintextPayload: plaintext,
        status: isSavedMessages ? 'sent' : 'sending',
        replyToId: payload.replyToId ?? null,
        burnTtlSeconds: burnTtl,
        burnAt: isSavedMessages && burnTtl > 0 ? computeLocalBurnAt(burnTtl, now) : null,
        isViewOnce: false,
        viewOnceConsumed: false,
        createdAt: now
      };

      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);
      await msgDAO.put(localMsg);

      const contact = state.contacts.find((c) => c.peer_id === payload.peerId);
      await convDAO.touchWithMessage({
        peerId: payload.peerId,
        peerUsername: isSavedMessages ? me.username : contact?.username,
        peerNickname: isSavedMessages ? me.nickname || me.username : contact?.nickname,
        peerAvatar: isSavedMessages ? me.avatar_url : contact?.avatar_url,
        preview: buildPreview(plaintext),
        timestamp: now,
        incrementUnread: false
      });

      if (isSavedMessages) {
        triggerMediaShimmer(clientMsgId);
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
        logger.info('media', 'send_voice_saved', '收藏夹加密语音条已上传并存入本地', {
          object_key: presign.object_key,
          duration_sec: plaintext.media?.duration_sec
        });
        return localMsg;
      }

      await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());

      if (state.deviceKeyConflictOpen) {
        await msgDAO.markQueuedForRetry(clientMsgId, null);
        localMsg.status = 'queued';
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        return localMsg;
      }

      try {
        const encryptedEnvelope = await getCryptoProvider().encrypt(payload.peerId, plaintext);
        const pendingEnv: PendingEncryptedEnvelope = {
          envelopeType: encryptedEnvelope.envelopeType,
          ciphertext: encryptedEnvelope.ciphertext
        };
        const proof = buildCryptoProof(
          encryptedEnvelope.envelopeType,
          encryptedEnvelope.ciphertext,
          plaintext.media?.sha256
        );
        await msgDAO.savePendingEnvelope(clientMsgId, pendingEnv, proof);
        localMsg.pendingEnvelope = pendingEnv;
        localMsg.cryptoProof = proof;
        triggerMediaShimmer(clientMsgId);
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        const sent = chatWSClient.sendMessage({
          client_msg_id: clientMsgId,
          to_user_id: payload.peerId,
          envelope_type: encryptedEnvelope.envelopeType,
          ciphertext: encryptedEnvelope.ciphertext
        });
        if (!sent) {
          await msgDAO.markQueuedForRetry(clientMsgId, pendingEnv);
          localMsg.status = 'queued';
          await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
          logger.info('media', 'queue_voice', '实时通道暂未连接，加密语音已加入本地保序重发队列', {
            peer_id: payload.peerId,
            client_msg_id: clientMsgId
          });
          return localMsg;
        }
        if (state.firstUnreadMsgIdByPeer[payload.peerId]) {
          commit('SET_FIRST_UNREAD_MSG_ID', { peerId: payload.peerId, msgId: null });
        }
      } catch (err) {
        if (isOfflineOrNetworkEncryptError(err, state.wsState)) {
          await msgDAO.markQueuedForRetry(clientMsgId, null);
          localMsg.status = 'queued';
          await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
          return localMsg;
        }
        logger.error('media', 'send_voice', '加密语音条信封发送失败', { peer_id: payload.peerId }, err);
        await msgDAO.updateStatus(clientMsgId, 'failed');
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        throw err;
      }

      logger.info('media', 'send_voice', '端侧加密语音条上传并发送完成', {
        peer_id: payload.peerId,
        object_key: presign.object_key,
        duration_sec: plaintext.media?.duration_sec
      });
      return localMsg;
    },
    async sendTextMessage(
      { commit, state },
      payload: { peerId: number; text: string; replyToId?: string | null }
    ): Promise<LocalMessage | null> {
      const me = state.user;
      if (!me) return null;
      const trimmed = payload.text.trim();
      if (!trimmed || trimmed.length > 4000) return null;

      const clientMsgId = createClientMsgId();
      const now = Date.now();
      const activeConv = state.conversations.find((c) => c.peerId === payload.peerId);
      const burnTtl = activeConv?.burnTtlSeconds ?? 0;
      const plaintext: MessagePlaintext = {
        v: 1,
        type: 'text',
        text: trimmed,
        reply_to: payload.replyToId ?? null,
        burn_ttl: burnTtl,
        view_once: false
      };

      const isSavedMessages = payload.peerId === me.id;
      const localMsg: LocalMessage = {
        id: clientMsgId,
        serverMsgId: '',
        peerId: payload.peerId,
        senderId: me.id,
        direction: 'out',
        contentType: 'text',
        plaintextPayload: plaintext,
        status: isSavedMessages ? 'sent' : state.deviceKeyConflictOpen ? 'queued' : 'sending',
        replyToId: payload.replyToId ?? null,
        burnTtlSeconds: burnTtl,
        burnAt: isSavedMessages && burnTtl > 0 ? computeLocalBurnAt(burnTtl, now) : null,
        isViewOnce: false,
        viewOnceConsumed: false,
        pendingEnvelope: null,
        createdAt: now
      };

      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);
      await msgDAO.put(localMsg);

      const contact = state.contacts.find((c) => c.peer_id === payload.peerId);
      await convDAO.touchWithMessage({
        peerId: payload.peerId,
        peerUsername: isSavedMessages ? me.username : contact?.username,
        peerNickname: isSavedMessages ? me.nickname || me.username : contact?.nickname,
        peerAvatar: isSavedMessages ? me.avatar_url : contact?.avatar_url,
        preview: buildPreview(plaintext),
        timestamp: now,
        incrementUnread: false
      });

      if (isSavedMessages) {
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
        return localMsg;
      }

      await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());

      if (state.deviceKeyConflictOpen) {
        return localMsg;
      }

      try {
        const encrypted = await getCryptoProvider().encrypt(payload.peerId, plaintext);
        const pendingEnv: PendingEncryptedEnvelope = {
          envelopeType: encrypted.envelopeType,
          ciphertext: encrypted.ciphertext
        };
        const proof = buildCryptoProof(encrypted.envelopeType, encrypted.ciphertext);
        await msgDAO.savePendingEnvelope(clientMsgId, pendingEnv, proof);
        localMsg.pendingEnvelope = pendingEnv;
        localMsg.cryptoProof = proof;
        markMessageAnimating(clientMsgId, 'encrypt-out');
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        const sent = chatWSClient.sendMessage({
          client_msg_id: clientMsgId,
          to_user_id: payload.peerId,
          envelope_type: encrypted.envelopeType,
          ciphertext: encrypted.ciphertext
        });
        if (!sent) {
          await msgDAO.markQueuedForRetry(clientMsgId, pendingEnv);
          localMsg.status = 'queued';
          await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
          logger.info('chat', 'queue_offline_message', '实时通道未就绪，已将加密信封写入本地保序重发队列', {
            peer_id: payload.peerId,
            client_msg_id: clientMsgId
          });
        } else if (state.firstUnreadMsgIdByPeer[payload.peerId]) {
          commit('SET_FIRST_UNREAD_MSG_ID', { peerId: payload.peerId, msgId: null });
        }
      } catch (err) {
        if (isOfflineOrNetworkEncryptError(err, state.wsState)) {
          await msgDAO.markQueuedForRetry(clientMsgId, null);
          localMsg.status = 'queued';
          await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
          logger.info('chat', 'queue_offline_plaintext', '弱网暂无法拉取对方公钥包，已加入本地保序待发队列', {
            peer_id: payload.peerId,
            client_msg_id: clientMsgId
          });
          return localMsg;
        }
        logger.error('chat', 'send_message', '消息加密或发送失败', { peer_id: payload.peerId }, err);
        await msgDAO.updateStatus(clientMsgId, 'failed');
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        ElMessage.error(extractApiErrorMessage(err, tr('chat.sendFailed')));
      }

      return localMsg;
    },
    async sendMediaMessage(
      { commit, state },
      payload: {
        peerId: number;
        file: File;
        caption?: string;
        viewOnce?: boolean;
        compressImage?: boolean;
        replyToId?: string | null;
        onProgress?: (percent: number) => void;
      }
    ): Promise<LocalMessage | null> {
      const me = state.user;
      if (!me) return null;

      const prepared = await prepareFileForEncryption(
        payload.file,
        Boolean(payload.compressImage)
      );
      const encryptedMedia = await encryptMediaBytes(prepared.bytes);

      const presign = await requestPresignUpload(encryptedMedia.ciphertext.byteLength);
      await uploadEncryptedBlob(presign.upload_url, encryptedMedia.ciphertext, payload.onProgress);

      const isImg = isImageMime(prepared.mime);
      const isVid = !isImg && isVideoMime(prepared.mime, prepared.name);
      const videoMeta = isVid ? await extractVideoPosterAndDuration(payload.file) : undefined;
      const isViewOnce = isImg && Boolean(payload.viewOnce);
      const activeConv = state.conversations.find((c) => c.peerId === payload.peerId);
      const burnTtl = isViewOnce ? 0 : (activeConv?.burnTtlSeconds ?? 0);
      const cleanCaption =
        (isImg || isVid) && payload.caption ? payload.caption.trim().slice(0, 1000) : '';
      const resolvedKind = isImg ? 'image' : isVid ? 'video' : 'file';

      const clientMsgId = createClientMsgId();
      const now = Date.now();
      const plaintext: MessagePlaintext = {
        v: 1,
        type: resolvedKind,
        text: cleanCaption,
        reply_to: payload.replyToId ?? null,
        burn_ttl: burnTtl,
        view_once: isViewOnce,
        media: {
          object_key: presign.object_key,
          file_key_b64: encryptedMedia.fileKeyB64,
          iv_b64: encryptedMedia.ivB64,
          sha256: encryptedMedia.sha256Hex,
          mime: prepared.mime,
          name: prepared.name,
          size: prepared.size,
          ...(videoMeta?.durationSec ? { duration_sec: videoMeta.durationSec } : {}),
          ...(videoMeta?.thumbDataUrl ? { thumb_b64: videoMeta.thumbDataUrl } : {}),
          ...(videoMeta?.width ? { width: videoMeta.width } : {}),
          ...(videoMeta?.height ? { height: videoMeta.height } : {})
        }
      };

      const isSavedMessages = payload.peerId === me.id;
      const localMsg: LocalMessage = {
        id: clientMsgId,
        serverMsgId: '',
        peerId: payload.peerId,
        senderId: me.id,
        direction: 'out',
        contentType: resolvedKind,
        plaintextPayload: plaintext,
        status: isSavedMessages ? 'sent' : 'sending',
        replyToId: payload.replyToId ?? null,
        burnTtlSeconds: burnTtl,
        burnAt: isSavedMessages && burnTtl > 0 ? computeLocalBurnAt(burnTtl, now) : null,
        isViewOnce,
        viewOnceConsumed: false,
        createdAt: now
      };

      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);
      await msgDAO.put(localMsg);

      const contact = state.contacts.find((c) => c.peer_id === payload.peerId);
      await convDAO.touchWithMessage({
        peerId: payload.peerId,
        peerUsername: isSavedMessages ? me.username : contact?.username,
        peerNickname: isSavedMessages ? me.nickname || me.username : contact?.nickname,
        peerAvatar: isSavedMessages ? me.avatar_url : contact?.avatar_url,
        preview: buildPreview(plaintext),
        timestamp: now,
        incrementUnread: false
      });

      if (isSavedMessages) {
        triggerMediaShimmer(clientMsgId);
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
        logger.info('media', 'send_media_saved', '收藏夹加密媒体已上传并存入本地', {
          object_key: presign.object_key,
          size_bytes: prepared.size
        });
        return localMsg;
      }

      await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 1);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());

      if (state.deviceKeyConflictOpen) {
        await msgDAO.markQueuedForRetry(clientMsgId, null);
        localMsg.status = 'queued';
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        return localMsg;
      }

      try {
        const encryptedEnvelope = await getCryptoProvider().encrypt(payload.peerId, plaintext);
        const pendingEnv: PendingEncryptedEnvelope = {
          envelopeType: encryptedEnvelope.envelopeType,
          ciphertext: encryptedEnvelope.ciphertext
        };
        const proof = buildCryptoProof(
          encryptedEnvelope.envelopeType,
          encryptedEnvelope.ciphertext,
          plaintext.media?.sha256
        );
        await msgDAO.savePendingEnvelope(clientMsgId, pendingEnv, proof);
        localMsg.pendingEnvelope = pendingEnv;
        localMsg.cryptoProof = proof;
        triggerMediaShimmer(clientMsgId);
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        const sent = chatWSClient.sendMessage({
          client_msg_id: clientMsgId,
          to_user_id: payload.peerId,
          envelope_type: encryptedEnvelope.envelopeType,
          ciphertext: encryptedEnvelope.ciphertext
        });
        if (!sent) {
          await msgDAO.markQueuedForRetry(clientMsgId, pendingEnv);
          localMsg.status = 'queued';
          await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
          logger.info('media', 'queue_media', '实时通道暂未连接，加密媒体信封已加入本地保序重发队列', {
            peer_id: payload.peerId,
            client_msg_id: clientMsgId
          });
          return localMsg;
        }
        if (state.firstUnreadMsgIdByPeer[payload.peerId]) {
          commit('SET_FIRST_UNREAD_MSG_ID', { peerId: payload.peerId, msgId: null });
        }
      } catch (err) {
        if (isOfflineOrNetworkEncryptError(err, state.wsState)) {
          await msgDAO.markQueuedForRetry(clientMsgId, null);
          localMsg.status = 'queued';
          await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
          return localMsg;
        }
        logger.error('media', 'send_media', '加密媒体信封发送失败', { peer_id: payload.peerId }, err);
        await msgDAO.updateStatus(clientMsgId, 'failed');
        await refreshPeerMessageWindow(commit, state, me.id, payload.peerId, 0);
        throw err;
      }

      logger.info('media', 'send_media', '端侧加密媒体上传并发送完成', {
        peer_id: payload.peerId,
        object_key: presign.object_key,
        view_once: isViewOnce,
        size_bytes: prepared.size
      });
      return localMsg;
    },
    async consumeViewOnceMessage({ commit, state }, message: LocalMessage): Promise<void> {
      const me = state.user;
      if (!me) return;
      revokeMediaObjectUrl(message.id);
      const msgDAO = getMessageDAO(me.id);
      await msgDAO.consumeViewOnceMedia(message.id);
      await refreshPeerMessageWindow(commit, state, me.id, message.peerId, 0);
      logger.info('media', 'consume_view_once', '单次查看图片已物理销毁密钥与记录', {
        peer_id: message.peerId,
        client_msg_id: message.id
      });
    },
    async flushQueuedMessages({ commit, state }): Promise<void> {
      if (flushQueueInFlight) {
        flushQueuePendingRerun = true;
        return flushQueueInFlight;
      }

      const runFlush = async (): Promise<void> => {
        do {
          flushQueuePendingRerun = false;
          const me = state.user;
          if (!me || state.wsState !== 'connected' || state.deviceKeyConflictOpen) {
            return;
          }

          const msgDAO = getMessageDAO(me.id);
          const queued = await msgDAO.listQueuedOutgoing();
          if (queued.length === 0) {
            return;
          }

          for (const item of queued) {
            if (!state.user || state.user.id !== me.id || state.wsState !== 'connected' || state.deviceKeyConflictOpen) {
              return;
            }
            const fresh = await msgDAO.getById(item.id);
            if (!fresh || fresh.status !== 'queued' || fresh.direction !== 'out') {
              continue;
            }

            await msgDAO.updateStatus(fresh.id, 'sending');
            await refreshPeerMessageWindow(commit, state, me.id, fresh.peerId, 0);

            try {
              let envelope = fresh.pendingEnvelope;
              if (!envelope) {
                const encrypted = await getCryptoProvider().encrypt(fresh.peerId, fresh.plaintextPayload);
                envelope = {
                  envelopeType: encrypted.envelopeType,
                  ciphertext: encrypted.ciphertext
                };
                const proof = buildCryptoProof(
                  encrypted.envelopeType,
                  encrypted.ciphertext,
                  fresh.plaintextPayload.media?.sha256
                );
                await msgDAO.savePendingEnvelope(fresh.id, envelope, proof);
                await refreshPeerMessageWindow(commit, state, me.id, fresh.peerId, 0);
              }

              const sent = chatWSClient.sendMessage({
                client_msg_id: fresh.id,
                to_user_id: fresh.peerId,
                envelope_type: envelope.envelopeType,
                ciphertext: envelope.ciphertext
              });
              if (!sent) {
                await msgDAO.markQueuedForRetry(fresh.id, envelope);
                await refreshPeerMessageWindow(commit, state, me.id, fresh.peerId, 0);
                return;
              }
            } catch (err) {
              if (isOfflineOrNetworkEncryptError(err, state.wsState)) {
                await msgDAO.markQueuedForRetry(fresh.id);
                await refreshPeerMessageWindow(commit, state, me.id, fresh.peerId, 0);
                return;
              }
              logger.warn('chat', 'flush_queue', '自动重发待发消息失败，已转为手动重试状态', { client_msg_id: fresh.id }, err);
              await msgDAO.updateStatus(fresh.id, 'failed');
              await refreshPeerMessageWindow(commit, state, me.id, fresh.peerId, 0);
            }
          }
        } while (flushQueuePendingRerun);
      };

      flushQueueInFlight = runFlush().finally(() => {
        flushQueueInFlight = null;
      });
      return flushQueueInFlight;
    },
    async retryFailedMessage({ commit, state }, message: LocalMessage): Promise<void> {
      const me = state.user;
      if (!me || message.direction !== 'out') return;
      const msgDAO = getMessageDAO(me.id);
      const latest = (await msgDAO.getById(message.id)) ?? message;
      sendTimeoutRetryCounts.delete(latest.id);
      await msgDAO.updateStatus(latest.id, 'sending');
      await refreshPeerMessageWindow(commit, state, me.id, latest.peerId, 0);

      try {
        let envelope = latest.pendingEnvelope;
        if (!envelope) {
          const encrypted = await getCryptoProvider().encrypt(latest.peerId, latest.plaintextPayload);
          envelope = {
            envelopeType: encrypted.envelopeType,
            ciphertext: encrypted.ciphertext
          };
          await msgDAO.savePendingEnvelope(
            latest.id,
            envelope,
            buildCryptoProof(
              encrypted.envelopeType,
              encrypted.ciphertext,
              latest.plaintextPayload.media?.sha256
            )
          );
          await refreshPeerMessageWindow(commit, state, me.id, latest.peerId, 0);
        }
        const sent = chatWSClient.sendMessage({
          client_msg_id: latest.id,
          to_user_id: latest.peerId,
          envelope_type: envelope.envelopeType,
          ciphertext: envelope.ciphertext
        });
        if (!sent) {
          await msgDAO.markQueuedForRetry(latest.id, envelope);
          await refreshPeerMessageWindow(commit, state, me.id, latest.peerId, 0);
        }
      } catch (err) {
        logger.warn('chat', 'retry_message', '重发消息失败', { client_msg_id: latest.id }, err);
        await msgDAO.updateStatus(latest.id, 'failed');
        await refreshPeerMessageWindow(commit, state, me.id, latest.peerId, 0);
        ElMessage.error(extractApiErrorMessage(err, tr('chat.sendFailed')));
      }
    },
    async handleMessageSendTimeout({ commit, dispatch, state }, clientMsgId: string): Promise<void> {
      const me = state.user;
      if (!me) return;
      const msgDAO = getMessageDAO(me.id);
      const existing = await msgDAO.getById(clientMsgId);
      if (!existing || existing.status !== 'sending') return;

      if (state.wsState !== 'connected') {
        await msgDAO.markQueuedForRetry(clientMsgId);
        await refreshPeerMessageWindow(commit, state, me.id, existing.peerId, 0);
        return;
      }

      const attempts = (sendTimeoutRetryCounts.get(clientMsgId) ?? 0) + 1;
      if (attempts <= MAX_CONNECTED_TIMEOUT_RETRIES) {
        sendTimeoutRetryCounts.set(clientMsgId, attempts);
        await msgDAO.markQueuedForRetry(clientMsgId);
        await refreshPeerMessageWindow(commit, state, me.id, existing.peerId, 0);
        const prevTimer = sendTimeoutTimers.get(clientMsgId);
        if (prevTimer) clearTimeout(prevTimer);
        const timer = setTimeout(() => {
          sendTimeoutTimers.delete(clientMsgId);
          void dispatch('flushQueuedMessages');
        }, 1200 * attempts);
        sendTimeoutTimers.set(clientMsgId, timer);
        return;
      }

      sendTimeoutRetryCounts.delete(clientMsgId);
      await msgDAO.updateStatus(clientMsgId, 'failed');
      await refreshPeerMessageWindow(commit, state, me.id, existing.peerId, 0);
    },
    async markMessageFailed({ commit, state }, clientMsgId: string): Promise<void> {
      const me = state.user;
      if (!me) return;
      const msgDAO = getMessageDAO(me.id);
      const existing = await msgDAO.getById(clientMsgId);
      if (!existing || (existing.status !== 'sending' && existing.status !== 'queued')) return;
      sendTimeoutRetryCounts.delete(clientMsgId);
      const timer = sendTimeoutTimers.get(clientMsgId);
      if (timer) {
        clearTimeout(timer);
        sendTimeoutTimers.delete(clientMsgId);
      }
      await msgDAO.updateStatus(clientMsgId, 'failed');
      await refreshPeerMessageWindow(commit, state, me.id, existing.peerId, 0);
    },
    async handleServerError({ dispatch }, payload: WSServerErrorPayload): Promise<void> {
      const targetId = payload.client_msg_id || payload.req_id;
      if (targetId) {
        await dispatch('markMessageFailed', targetId);
      }
      const msg = payload.message?.trim() || tr('chat.wsServerErrorFallback');
      ElMessage.error(msg);
    },
    async handleIncomingDeliver({ commit, dispatch, state }, payload: MsgDeliverPayload): Promise<void> {
      const me = state.user;
      if (!me) return;

      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);

      // Idempotent duplicate-delivery short-circuit: never call Double Ratchet decrypt() twice
      // on a client_msg_id we already received and decrypted from this peer.
      if (payload.client_msg_id) {
        const alreadyStored = await msgDAO.getById(payload.client_msg_id);
        if (
          alreadyStored &&
          alreadyStored.direction === 'in' &&
          alreadyStored.peerId === payload.from_user_id
        ) {
          chatWSClient.sendAck({
            server_msg_id: payload.server_msg_id,
            client_msg_id: payload.client_msg_id,
            ack_type: 'client_delivered',
            peer_id: payload.from_user_id
          });
          return;
        }
      }

      let plaintext: MessagePlaintext;
      try {
        plaintext = await getCryptoProvider().decrypt(
          payload.from_user_id,
          payload.envelope_type,
          payload.ciphertext
        );
      } catch (err) {
        const errName = err instanceof Error ? err.name : typeof err;
        const errMessage = err instanceof Error ? err.message : String(err ?? '');
        logger.warn(
          'chat',
          'decrypt_deliver',
          '解密收到的消息失败，写入本地不可解密占位提示并确认投递以终止离线重推死循环',
          {
            peer_id: payload.from_user_id,
            client_msg_id: payload.client_msg_id,
            server_msg_id: payload.server_msg_id,
            envelope_type: payload.envelope_type,
            err_name: errName,
            err_message: errMessage
          },
          err
        );

        const dedupId = payload.server_msg_id
          ? `undecryptable_${payload.server_msg_id}`
          : `undecryptable_${payload.client_msg_id || Date.now()}`;
        const existingByDedup = await msgDAO.getById(dedupId);
        const existingByClient = payload.client_msg_id ? await msgDAO.getById(payload.client_msg_id) : undefined;
        if (!existingByDedup && !existingByClient) {
          const createdAt = payload.created_at || Date.now();
          const noticeText = tr('system.undecryptableNotice');
          const placeholder: LocalMessage = {
            id: dedupId,
            serverMsgId: payload.server_msg_id,
            peerId: payload.from_user_id,
            senderId: 0,
            direction: 'in',
            contentType: 'system',
            plaintextPayload: {
              v: 1,
              type: 'system',
              text: noticeText,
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
            createdAt
          };
          await msgDAO.put(placeholder);

          const contact = state.contacts.find((c) => c.peer_id === payload.from_user_id);
          await convDAO.touchWithMessage({
            peerId: payload.from_user_id,
            peerUsername: contact?.username,
            peerNickname: contact?.nickname,
            peerAvatar: contact?.avatar_url,
            preview: tr('system.undecryptablePreview'),
            timestamp: createdAt,
            incrementUnread: state.activePeerId !== payload.from_user_id
          });
          await refreshPeerMessageWindow(commit, state, me.id, payload.from_user_id, 1);
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
        }

        // Send client_delivered ACK immediately so server deletes the undecryptable offline dead-letter
        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: payload.client_msg_id,
          ack_type: 'client_delivered',
          peer_id: payload.from_user_id
        });
        return;
      }

      // Handle E2EE burn_timer_update control message
      if (plaintext.type === 'burn_timer_update') {
        const nextTtl = Math.max(0, plaintext.burn_ttl ?? 0);
        const contact = state.contacts.find((c) => c.peer_id === payload.from_user_id);
        const existingConv = await convDAO.getByPeerId(payload.from_user_id);
        const durLabel = localizedBurnDuration(nextTtl);
        if (!existingConv) {
          await convDAO.touchWithMessage({
            peerId: payload.from_user_id,
            peerUsername: contact?.username,
            peerNickname: contact?.nickname,
            peerAvatar: contact?.avatar_url,
            preview:
              nextTtl > 0
                ? tr('system.previewBurnEnabled', { duration: durLabel })
                : tr('system.previewBurnDisabled'),
            timestamp: payload.created_at || Date.now(),
            incrementUnread: false
          });
        }
        await convDAO.setBurnTtlSeconds(payload.from_user_id, nextTtl);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());

        const sysText =
          nextTtl > 0
            ? tr('system.burnEnabledPeer', { duration: durLabel })
            : tr('system.burnDisabledPeer');
        await dispatch('insertSystemWarning', { peerId: payload.from_user_id, text: sysText });

        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: payload.client_msg_id,
          ack_type: 'client_delivered',
          peer_id: payload.from_user_id
        });
        return;
      }

      // Handle E2EE pin_update control message
      if (plaintext.type === 'pin_update') {
        const targetId = plaintext.pin_target_id ? plaintext.pin_target_id.trim() : null;
        if (targetId) {
          const targetMsg = await msgDAO.getById(targetId);
          if (targetMsg && targetMsg.peerId !== payload.from_user_id) {
            logger.warn('chat', 'pin_update', '忽略跨会话置顶消息请求（归属会话不匹配）', {
              from_user_id: payload.from_user_id,
              target_msg_id: targetId
            });
          } else if (!targetMsg || (targetMsg.status !== 'revoked' && !targetMsg.isViewOnce)) {
            const preview = targetMsg
              ? buildPreview(targetMsg.plaintextPayload)
              : (plaintext.text || '').slice(0, 60);
            await convDAO.setPinnedMessage(payload.from_user_id, targetId, preview);
            commit('SET_CONVERSATIONS', await convDAO.listSorted());
            await dispatch('insertSystemWarning', {
              peerId: payload.from_user_id,
              text: tr('chat.pinSystemPeer')
            });
          }
        } else {
          await convDAO.setPinnedMessage(payload.from_user_id, null, '');
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
          await dispatch('insertSystemWarning', {
            peerId: payload.from_user_id,
            text: tr('chat.unpinSystemPeer')
          });
        }

        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: payload.client_msg_id,
          ack_type: 'client_delivered',
          peer_id: payload.from_user_id
        });
        return;
      }

      // Handle E2EE message reaction control envelope (owner & peer conversation verified)
      if (plaintext.type === 'reaction') {
        const rx = plaintext.reaction;
        if (rx) {
          const updated = await msgDAO.applyMessageReaction(
            rx.target_msg_id,
            rx.emoji,
            payload.from_user_id,
            rx.action,
            payload.from_user_id
          );
          if (updated) {
            await refreshPeerMessageWindow(commit, state, me.id, payload.from_user_id, 0);
          }
        }

        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: payload.client_msg_id,
          ack_type: 'client_delivered',
          peer_id: payload.from_user_id
        });
        return;
      }

      // Handle E2EE message edit control envelope (in-place update, owner verified, burn timer preserved)
      if (plaintext.type === 'edit') {
        const targetId = plaintext.edit_target_id?.trim();
        if (targetId) {
          const edited = await msgDAO.editMessageText(
            targetId,
            plaintext.text,
            payload.created_at || Date.now(),
            payload.from_user_id,
            payload.from_user_id
          );
          if (edited) {
            const updatedList = await refreshPeerMessageWindow(
              commit,
              state,
              me.id,
              payload.from_user_id,
              0
            );
            const editedPreview = buildPreview(edited.plaintextPayload);
            const pinnedUpdated = await convDAO.updatePinnedPreviewIfMatches(
              payload.from_user_id,
              edited.id,
              editedPreview
            );
            const latestVisible = [...updatedList]
              .reverse()
              .find((m) => m.contentType !== 'system' && m.status !== 'revoked');
            if (latestVisible && latestVisible.id === edited.id) {
              await convDAO.touchWithMessage({
                peerId: payload.from_user_id,
                preview: editedPreview,
                timestamp: edited.createdAt,
                incrementUnread: false
              });
              commit('SET_CONVERSATIONS', await convDAO.listSorted());
            } else if (pinnedUpdated) {
              commit('SET_CONVERSATIONS', await convDAO.listSorted());
            }
          }
        }

        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: payload.client_msg_id,
          ack_type: 'client_delivered',
          peer_id: payload.from_user_id
        });
        return;
      }

      const existing = await msgDAO.getById(payload.client_msg_id);
      const createdAt = payload.created_at || Date.now();
      if (!existing) {
        const cryptoProof = buildCryptoProof(
          payload.envelope_type,
          payload.ciphertext,
          plaintext.media?.sha256
        );
        const resolvedIncomingType =
          plaintext.type === 'file' &&
          plaintext.media &&
          isVideoMime(plaintext.media.mime, plaintext.media.name)
            ? 'video'
            : plaintext.type;
        const incoming: LocalMessage = {
          id: payload.client_msg_id,
          serverMsgId: payload.server_msg_id,
          peerId: payload.from_user_id,
          senderId: payload.from_user_id,
          direction: 'in',
          contentType: resolvedIncomingType,
          plaintextPayload: {
            ...plaintext,
            type: resolvedIncomingType
          },
          status: 'delivered',
          replyToId: plaintext.reply_to ?? null,
          burnTtlSeconds: plaintext.burn_ttl ?? 0,
          burnAt: null,
          isViewOnce: Boolean(plaintext.view_once),
          viewOnceConsumed: false,
          cryptoProof,
          createdAt
        };
        await msgDAO.put(incoming);

        const isActive = state.activePeerId === payload.from_user_id;
        const canAutoRead = isActive && isViewportReadableForReadReceipt();
        if (canAutoRead) {
          if (resolvedIncomingType === 'text') {
            markMessageAnimating(payload.client_msg_id, 'decrypt-in');
          } else if (
            resolvedIncomingType === 'image' ||
            resolvedIncomingType === 'video' ||
            resolvedIncomingType === 'file' ||
            resolvedIncomingType === 'audio'
          ) {
            triggerMediaShimmer(payload.client_msg_id);
          }
        }
        const contact = state.contacts.find((c) => c.peer_id === payload.from_user_id);
        const existingConvBefore = await convDAO.getByPeerId(payload.from_user_id);
        await convDAO.touchWithMessage({
          peerId: payload.from_user_id,
          peerUsername: contact?.username,
          peerNickname: contact?.nickname,
          peerAvatar: contact?.avatar_url,
          preview: buildPreview(plaintext),
          timestamp: createdAt,
          incrementUnread: !canAutoRead
        });

        if (isActive && !canAutoRead && !state.firstUnreadMsgIdByPeer[payload.from_user_id]) {
          commit('SET_FIRST_UNREAD_MSG_ID', {
            peerId: payload.from_user_id,
            msgId: payload.client_msg_id
          });
        }

        await refreshPeerMessageWindow(commit, state, me.id, payload.from_user_id, 1);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());

        triggerIncomingPrivacyAlert({
          isConversationMuted: Boolean(existingConvBefore?.muted),
          contentType: plaintext.type
        });
      }

      // Immediately acknowledge delivery so server physically deletes offline_messages row
      chatWSClient.sendAck({
        server_msg_id: payload.server_msg_id,
        client_msg_id: payload.client_msg_id,
        ack_type: 'client_delivered',
        peer_id: payload.from_user_id
      });

      if (state.activePeerId === payload.from_user_id && isViewportReadableForReadReceipt()) {
        await dispatch('sendReadReceiptForPeer', payload.from_user_id);
      }
    },
    async handleIncomingAck({ commit, state }, payload: MsgAckPayload): Promise<void> {
      const me = state.user;
      if (!me || !payload.client_msg_id) return;
      const msgDAO = getMessageDAO(me.id);
      const existing = await msgDAO.getById(payload.client_msg_id);
      if (!existing || existing.status === 'revoked') return;

      sendTimeoutRetryCounts.delete(existing.id);
      const timer = sendTimeoutTimers.get(existing.id);
      if (timer) {
        clearTimeout(timer);
        sendTimeoutTimers.delete(existing.id);
      }

      if (
        payload.ack_type === 'server_received' &&
        (existing.status === 'queued' || existing.status === 'sending' || existing.status === 'failed')
      ) {
        await msgDAO.updateStatus(existing.id, 'sent', payload.server_msg_id);
      } else if (
        payload.ack_type === 'client_delivered' &&
        existing.status !== 'read'
      ) {
        await msgDAO.updateStatus(existing.id, 'delivered', payload.server_msg_id);
      } else {
        return;
      }

      await refreshPeerMessageWindow(commit, state, me.id, existing.peerId, 0);
    },
    async sendReadReceiptForPeer({ commit, state }, peerId: number): Promise<void> {
      const me = state.user;
      if (!me || peerId === me.id) return;
      if (!isViewportReadableForReadReceipt()) return;

      const localNow = Date.now();
      const msgDAO = getMessageDAO(me.id);
      const armedIds = await msgDAO.armIncomingBurnTimers(peerId, localNow);
      if (armedIds.length > 0) {
        await refreshPeerMessageWindow(commit, state, me.id, peerId, 0);
      }

      const messages = await msgDAO.listByPeer(peerId);
      let latestIncoming: LocalMessage | null = null;
      let hasBurnIncoming = armedIds.length > 0;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const item = messages[i];
        if (item.direction === 'in' && item.contentType !== 'system') {
          if (!latestIncoming) {
            latestIncoming = item;
          }
          if (item.burnTtlSeconds > 0) {
            hasBurnIncoming = true;
          }
        }
      }
      if (!latestIncoming) return;

      // Normal read receipts honor hide_read_receipt; burn-after-reading messages always sync via force_burn_sync.
      if (me.hide_read_receipt && !hasBurnIncoming) return;

      chatWSClient.sendRead({
        peer_id: peerId,
        up_to_msg_id: latestIncoming.id,
        read_at: localNow,
        force_burn_sync: hasBurnIncoming || undefined
      });
    },
    async handleIncomingRead({ commit, state }, payload: MsgReadPayload): Promise<void> {
      const me = state.user;
      if (!me) return;

      // Acknowledge replayed offline burn_read control event immediately so server removes it.
      if (payload.server_msg_id) {
        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: `burn_read:${payload.up_to_msg_id}`,
          ack_type: 'client_delivered'
        });
      }

      if (me.hide_read_receipt && !payload.force_burn_sync) return;

      const msgDAO = getMessageDAO(me.id);
      // Strictly use local Date.now() instead of remote payload.read_at to prevent clock-skew instant burn.
      await msgDAO.markOutgoingReadUpTo(payload.peer_id, payload.up_to_msg_id, Date.now(), {
        burnOnly: Boolean(payload.burn_only || (me.hide_read_receipt && payload.force_burn_sync))
      });
      await refreshPeerMessageWindow(commit, state, me.id, payload.peer_id, 0);
    },
    async setConversationBurnTtl(
      { commit, dispatch, state },
      payload: { peerId: number; burnTtlSeconds: number }
    ): Promise<void> {
      const me = state.user;
      if (!me) return;
      const nextTtl = Math.max(0, payload.burnTtlSeconds);
      const convDAO = getConversationDAO(me.id);
      await convDAO.setBurnTtlSeconds(payload.peerId, nextTtl);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());

      const durLabel = localizedBurnDuration(nextTtl);
      const sysText =
        nextTtl > 0
          ? tr('system.burnEnabledSelf', { duration: durLabel })
          : tr('system.burnDisabledSelf');
      await dispatch('insertSystemWarning', { peerId: payload.peerId, text: sysText });

      if (payload.peerId === me.id) {
        return;
      }

      const controlPayload: MessagePlaintext = {
        v: 1,
        type: 'burn_timer_update',
        text: '',
        reply_to: null,
        burn_ttl: nextTtl,
        view_once: false
      };
      try {
        const encrypted = await getCryptoProvider().encrypt(payload.peerId, controlPayload);
        const sent = chatWSClient.sendMessage({
          client_msg_id: `burn_${createClientMsgId()}`,
          to_user_id: payload.peerId,
          envelope_type: encrypted.envelopeType,
          ciphertext: encrypted.ciphertext
        });
        if (!sent) {
          ElMessage.warning(tr('chat.burnSyncFailed'));
        }
      } catch (err) {
        logger.warn(
          'burn_timer',
          'send_update',
          '发送阅后即焚时长同步消息失败',
          { peer_id: payload.peerId, burn_ttl: nextTtl },
          err
        );
        ElMessage.error(extractApiErrorMessage(err, tr('chat.burnSyncFailed')));
      }
    },
    async handleBurnMessagesExpired({ commit, state }, expired: LocalMessage[]): Promise<void> {
      const me = state.user;
      if (!me || expired.length === 0) return;

      const affectedPeers = new Set<number>();
      const expiredIdsByPeer = new Map<number, string[]>();
      for (const m of expired) {
        revokeMediaObjectUrl(m.id);
        affectedPeers.add(m.peerId);
        const list = expiredIdsByPeer.get(m.peerId) ?? [];
        list.push(m.id);
        expiredIdsByPeer.set(m.peerId, list);
      }

      const convDAO = getConversationDAO(me.id);

      for (const peerId of affectedPeers) {
        const peerExpiredIds = expiredIdsByPeer.get(peerId) ?? [];
        await convDAO.clearPinnedMessageIfMatches(peerId, peerExpiredIds);
        const remaining = await refreshPeerMessageWindow(commit, state, me.id, peerId, 0);

        const latestVisible = [...remaining]
          .reverse()
          .find((m) => m.contentType !== 'system' && m.status !== 'revoked');
        const preview = latestVisible ? buildPreview(latestVisible.plaintextPayload) : tr('system.previewBurned');
        const existingConv = await convDAO.getByPeerId(peerId);
        if (existingConv) {
          await convDAO.touchWithMessage({
            peerId,
            preview,
            timestamp: latestVisible?.createdAt ?? existingConv.lastMsgAt,
            incrementUnread: false
          });
        }
      }

      commit('SET_CONVERSATIONS', await convDAO.listSorted());
    },
    async revokeMessage({ commit, state }, message: LocalMessage): Promise<void> {
      const me = state.user;
      if (!me || message.direction !== 'out') return;

      cancelMessageRetryTracking(message.id);
      if (message.peerId !== me.id) {
        chatWSClient.sendRevoke({
          peer_id: message.peerId,
          target_client_msg_id: message.id
        });
      }

      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);
      revokeMediaObjectUrl(message.id);
      await msgDAO.markRevoked(message.id);
      const unpinned = await convDAO.clearPinnedMessageIfMatches(message.peerId, [message.id]);
      const updatedList = await refreshPeerMessageWindow(commit, state, me.id, message.peerId, 0);

      const latestNonSystem = [...updatedList]
        .reverse()
        .find((m) => m.contentType !== 'system');
      if (latestNonSystem && latestNonSystem.id === message.id) {
        await convDAO.touchWithMessage({
          peerId: message.peerId,
          preview: tr('system.previewRevokedSelf'),
          timestamp: latestNonSystem.createdAt,
          incrementUnread: false
        });
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      } else if (unpinned) {
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      }
      logger.info('chat', 'revoke_message', '已双向撤回消息', {
        peer_id: message.peerId,
        client_msg_id: message.id
      });
    },
    async handleIncomingRevoke({ commit, state }, payload: MsgRevokePayload): Promise<void> {
      const me = state.user;
      if (!me) return;
      const msgDAO = getMessageDAO(me.id);
      const convDAO = getConversationDAO(me.id);

      const revoked = await msgDAO.markRevoked(payload.target_client_msg_id, {
        expectedPeerId: payload.peer_id,
        expectedDirection: 'in'
      });
      if (revoked) {
        revokeMediaObjectUrl(revoked.id);
        const unpinned = await convDAO.clearPinnedMessageIfMatches(revoked.peerId, [revoked.id]);
        const updatedList = await refreshPeerMessageWindow(commit, state, me.id, revoked.peerId, 0);

        const latestNonSystem = [...updatedList]
          .reverse()
          .find((m) => m.contentType !== 'system');
        if (latestNonSystem && latestNonSystem.id === revoked.id) {
          await convDAO.touchWithMessage({
            peerId: revoked.peerId,
            preview: tr('system.previewRevokedPeer'),
            timestamp: latestNonSystem.createdAt,
            incrementUnread: false
          });
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
        } else if (unpinned) {
          commit('SET_CONVERSATIONS', await convDAO.listSorted());
        }
      }

      if (payload.server_msg_id) {
        chatWSClient.sendAck({
          server_msg_id: payload.server_msg_id,
          client_msg_id: `revoke:${payload.target_client_msg_id}`,
          ack_type: 'client_delivered'
        });
      }
    },
    async deleteLocalMessage({ dispatch }, message: LocalMessage): Promise<void> {
      await dispatch('deleteLocalMessagesBatch', {
        peerId: message.peerId,
        messageIds: [message.id]
      });
    },
    handleIncomingTyping({ commit }, payload: TypingPayload): void {
      commit('SET_PEER_TYPING', { peerId: payload.peer_id, isTyping: payload.is_typing });
      const existingTimer = typingClearTimers.get(payload.peer_id);
      if (existingTimer) {
        clearTimeout(existingTimer);
        typingClearTimers.delete(payload.peer_id);
      }
      if (payload.is_typing) {
        const timer = setTimeout(() => {
          typingClearTimers.delete(payload.peer_id);
          commit('SET_PEER_TYPING', { peerId: payload.peer_id, isTyping: false });
        }, 4500);
        typingClearTimers.set(payload.peer_id, timer);
      }
    },
    sendTypingSignal({ state }, payload: { peerId: number; isTyping: boolean }): void {
      if (state.user && payload.peerId === state.user.id) return;
      chatWSClient.sendTyping({
        peer_id: payload.peerId,
        is_typing: payload.isTyping
      });
    },
    async togglePinConversation({ commit, state }, peerId: number): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      const pinned = await dao.togglePin(peerId);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      logger.info('store', 'toggle_pin', '已切换会话置顶状态', { peer_id: peerId, pinned });
    },
    async setConversationPinnedMessage(
      { commit, dispatch, state },
      payload: { peerId: number; message: LocalMessage | null }
    ): Promise<boolean> {
      const me = state.user;
      if (!me) return false;
      const target = payload.message;
      if (target && (target.isViewOnce || target.status === 'revoked' || target.contentType === 'system')) {
        return false;
      }

      const pinnedMessageId = target ? target.id : null;
      const pinnedPreview = target ? buildPreview(target.plaintextPayload) : '';
      const convDAO = getConversationDAO(me.id);
      await convDAO.setPinnedMessage(payload.peerId, pinnedMessageId, pinnedPreview);
      commit('SET_CONVERSATIONS', await convDAO.listSorted());

      await dispatch('insertSystemWarning', {
        peerId: payload.peerId,
        text: pinnedMessageId ? tr('chat.pinSystemSelf') : tr('chat.unpinSystemSelf')
      });

      // Saved Messages (self chat) stays strictly local with zero WebSocket traffic
      if (payload.peerId !== me.id) {
        const controlPlaintext: MessagePlaintext = {
          v: 1,
          type: 'pin_update',
          text: pinnedPreview,
          reply_to: null,
          burn_ttl: 0,
          view_once: false,
          pin_target_id: pinnedMessageId
        };
        try {
          const encrypted = await getCryptoProvider().encrypt(payload.peerId, controlPlaintext);
          const sent = chatWSClient.sendMessage({
            client_msg_id: createClientMsgId(),
            to_user_id: payload.peerId,
            envelope_type: encrypted.envelopeType,
            ciphertext: encrypted.ciphertext
          });
          if (!sent) {
            ElMessage.warning(tr('chat.pinSyncFailed'));
          }
        } catch (err) {
          logger.warn('chat', 'pin_update', '发送 E2EE 置顶消息同步帧失败', { peer_id: payload.peerId }, err);
          ElMessage.error(extractApiErrorMessage(err, tr('chat.pinSyncFailed')));
        }
      }

      logger.info('chat', 'pin_message', pinnedMessageId ? '已置顶会话消息' : '已取消会话置顶消息', {
        peer_id: payload.peerId,
        pinned_msg_id: pinnedMessageId
      });
      return true;
    },
    async toggleMuteConversation({ commit, state }, peerId: number): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      const muted = await dao.toggleMute(peerId);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      logger.info('store', 'toggle_mute', '已切换会话免打扰状态', { peer_id: peerId, muted });
    },
    async deleteLocalConversation({ commit, state }, peerId: number): Promise<void> {
      const userId = state.user?.id;
      const dao = getConversationDAO(userId);
      const msgDAO = getMessageDAO(userId);
      const existingIds = await msgDAO.listIdsByPeer(peerId);
      for (const id of existingIds) {
        cancelMessageRetryTracking(id);
        revokeMediaObjectUrl(id);
      }
      await dao.deleteLocal(peerId);
      await msgDAO.deleteAllForPeer(peerId);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      commit('SET_PEER_MESSAGES', { peerId, messages: [] });
      if (state.activePeerId === peerId) {
        commit('SET_ACTIVE_PEER_ID', null);
      }
      logger.info('store', 'delete_local_conversation', '已删除本地会话记录', { peer_id: peerId });
    },
    async clearConversationMessages({ commit, state }, peerId: number): Promise<void> {
      const userId = state.user?.id;
      if (!userId) return;
      const convDAO = getConversationDAO(userId);
      const msgDAO = getMessageDAO(userId);
      const existingIds = await msgDAO.listIdsByPeer(peerId);
      for (const id of existingIds) {
        cancelMessageRetryTracking(id);
        revokeMediaObjectUrl(id);
      }
      await msgDAO.deleteAllForPeer(peerId);
      await convDAO.clearHistory(peerId);
      commit('SET_PEER_MESSAGES', { peerId, messages: [] });
      commit('SET_PEER_HAS_MORE_HISTORY', { peerId, hasMore: false });
      commit('SET_FIRST_UNREAD_MSG_ID', { peerId, msgId: null });
      commit('SET_CONVERSATIONS', await convDAO.listSorted());
      logger.info('store', 'clear_conversation_messages', '已清空单会话本地聊天记录（保留联系人与加密会话）', {
        peer_id: peerId,
        deleted_count: existingIds.length
      });
    },
    async setPeerRemark(
      { commit, state },
      payload: { peerId: number; remark: string }
    ): Promise<string> {
      const userId = state.user?.id;
      if (!userId) return '';
      const clean = setContactRemark(userId, payload.peerId, payload.remark);
      const convDAO = getConversationDAO(userId);
      const existing = await convDAO.getByPeerId(payload.peerId);
      if (existing) {
        await convDAO.setRemark(payload.peerId, clean);
        commit('SET_CONVERSATIONS', await convDAO.listSorted());
      } else {
        // Trigger reactivity for contact list getters even before conversation creation
        commit('SET_CONVERSATIONS', [...state.conversations]);
      }
      logger.info('store', 'set_peer_remark', '已更新联系人本地零知识备注', {
        peer_id: payload.peerId,
        has_remark: Boolean(clean)
      });
      return clean;
    },
    async setConversationManualUnread(
      { commit, state },
      payload: { peerId: number; manualUnread: boolean }
    ): Promise<void> {
      const userId = state.user?.id;
      if (!userId) return;
      const convDAO = getConversationDAO(userId);
      if (payload.manualUnread) {
        await convDAO.setManualUnread(payload.peerId, true);
        if (state.activePeerId === payload.peerId) {
          commit('SET_ACTIVE_PEER_ID', null);
        }
      } else {
        await convDAO.setUnreadCount(payload.peerId, 0);
      }
      commit('SET_CONVERSATIONS', await convDAO.listSorted());
      logger.info('store', 'manual_unread', '已切换会话手动未读标记', {
        peer_id: payload.peerId,
        manual_unread: payload.manualUnread
      });
    },
    async setContactBlocked(
      { commit, dispatch, state },
      payload: { peerId: number; blocked: boolean }
    ): Promise<ContactItem> {
      const nextStatus: ContactStatus = payload.blocked
        ? CONTACT_STATUS_BLOCKED
        : CONTACT_STATUS_NORMAL;
      const updated = await updateContactStatus(payload.peerId, nextStatus);

      const existsIdx = state.contacts.findIndex((c) => c.peer_id === updated.peer_id);
      const nextContacts =
        existsIdx >= 0
          ? state.contacts.map((c, idx) => (idx === existsIdx ? updated : c))
          : [updated, ...state.contacts];
      commit('SET_CONTACTS', nextContacts);

      if (payload.blocked) {
        await terminateActiveCallWithPeer(payload.peerId);
        const typingTimer = typingClearTimers.get(payload.peerId);
        if (typingTimer) {
          clearTimeout(typingTimer);
          typingClearTimers.delete(payload.peerId);
        }
        commit('SET_PEER_TYPING', { peerId: payload.peerId, isTyping: false });
        void dispatch('loadFriendRequests').catch(() => undefined);
      }

      logger.info('store', 'set_contact_blocked', '已更新联系人拉黑状态', {
        peer_id: payload.peerId,
        blocked: payload.blocked
      });
      return updated;
    },
    async removeContact({ commit, state }, peerId: number): Promise<void> {
      await deleteContact(peerId);
      await terminateActiveCallWithPeer(peerId);
      const typingTimer = typingClearTimers.get(peerId);
      if (typingTimer) {
        clearTimeout(typingTimer);
        typingClearTimers.delete(peerId);
      }
      commit('SET_PEER_TYPING', { peerId, isTyping: false });

      if (state.user) {
        const msgDAO = getMessageDAO(state.user.id);
        const cancelledIds = await msgDAO.cancelPendingOutgoingForPeer(peerId);
        for (const id of cancelledIds) {
          cancelMessageRetryTracking(id);
        }
        if (cancelledIds.length > 0 && state.messagesByPeer[peerId]) {
          await refreshPeerMessageWindow(commit, state, state.user.id, peerId, 0);
        }
      }

      const signalProvider = getActiveSignalProvider();
      if (signalProvider) {
        try {
          await signalProvider.clearPeerSession(peerId);
        } catch (err) {
          logger.warn('crypto', 'clear_peer_session', '删除联系人后清理 Signal 会话失败', { peer_id: peerId }, err);
        }
      } else if (state.user) {
        try {
          const db = getChatLocalDB(state.user.id);
          await db.signal_sessions.delete(`${peerId}.1`);
          await db.identity.delete(`peerIdentity:${peerId}`);
        } catch (err) {
          logger.warn('crypto', 'clear_peer_session', '删除联系人后直接清理本地会话缓存失败', { peer_id: peerId }, err);
        }
      }
      commit(
        'SET_CONTACTS',
        state.contacts.filter((c) => c.peer_id !== peerId)
      );
      logger.info('store', 'remove_contact', '已移除联系人并清理本地加密会话', { peer_id: peerId });
    },
    async resetPeerCryptoSession(_ctx, peerId: number): Promise<void> {
      const provider = getActiveSignalProvider();
      if (!provider) {
        throw new Error('Crypto provider not initialized');
      }
      await provider.resetPeerSession(peerId);
    },
    cleanupSessionRuntime({ commit, dispatch }): void {
      dispatch('disconnectWebSocket');
      revokeAllMediaObjectUrls();
      resetCryptoProvider();
      closeAllLocalDBs();
      usePrivacyGuard(false).resetOnLogout();
      commit('CLEAR_SESSION');
    },
    async logout({ dispatch, state }, options?: { clearLocalRecords?: boolean }): Promise<void> {
      const userId = state.user?.id;
      await disableZeroKnowledgeWebPush(userId, { notifyServer: true });
      await dispatch('cleanupSessionRuntime');
      if (options?.clearLocalRecords) {
        try {
          await deleteChatLocalDB(userId);
          logger.info('store', 'logout', '已清除本地加密聊天记录数据库');
        } catch (err) {
          logger.warn('store', 'logout', '清除本地数据库失败', undefined, err);
        }
      }
      logger.info('store', 'logout', '用户已安全退出登录');
    },
    async deleteAccount({ dispatch, state }, payload: { password: string }): Promise<void> {
      const userId = state.user?.id;
      await deleteMyAccount(payload.password);
      await disableZeroKnowledgeWebPush(userId, { notifyServer: false });
      clearAllContactRemarks(userId);
      await dispatch('cleanupSessionRuntime');
      try {
        await deleteChatLocalDB(userId);
      } catch (err) {
        logger.warn('store', 'delete_account', '删除已注销账号的本地数据库失败', { user_id: userId }, err);
      }
      logger.info('store', 'delete_account', '账号已在服务端永久注销并清理本机加密数据', {
        user_id: userId
      });
    }
  }
});
