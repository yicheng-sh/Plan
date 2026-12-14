import { createStore } from 'vuex';
import { getServerUrl, resetServerUrl, setServerUrl } from '@/config';
import { tokenStorage } from '@/api/http';
import { loginAccount, registerAccount } from '@/api/auth';
import { fetchMyProfile, updateMyProfile } from '@/api/user';
import {
  addContact,
  deleteContact,
  fetchContacts,
  updateContactStatus
} from '@/api/contact';
import { deleteChatLocalDB } from '@/db/index';
import { getConversationDAO } from '@/db/conversationDao';
import type {
  AuthResponse,
  LoginPayload,
  RegisterPayload,
  UpdateProfilePayload,
  UserProfile
} from '@/types/auth';
import {
  CONTACT_STATUS_BLOCKED,
  CONTACT_STATUS_NORMAL,
  type AddContactPayload,
  type ContactItem,
  type ContactStatus,
  type LocalConversation
} from '@/types/contact';
import { logger } from '@/utils/logger';

export interface RootState {
  serverUrl: string;
  user: UserProfile | null;
  accessToken: string | null;
  initialized: boolean;
  contacts: ContactItem[];
  conversations: LocalConversation[];
  activePeerId: number | null;
}

export const store = createStore<RootState>({
  state(): RootState {
    return {
      serverUrl: getServerUrl(),
      user: null,
      accessToken: tokenStorage.getAccessToken(),
      initialized: false,
      contacts: [],
      conversations: [],
      activePeerId: null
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
    SET_USER(state, user: UserProfile | null) {
      state.user = user;
    },
    CLEAR_SESSION(state) {
      state.user = null;
      state.accessToken = null;
      state.contacts = [];
      state.conversations = [];
      state.activePeerId = null;
      tokenStorage.clearTokens();
    },
    SET_INITIALIZED(state, value: boolean) {
      state.initialized = value;
    },
    SET_CONTACTS(state, contacts: ContactItem[]) {
      state.contacts = contacts;
    },
    SET_CONVERSATIONS(state, conversations: LocalConversation[]) {
      state.conversations = conversations;
    },
    SET_ACTIVE_PEER_ID(state, peerId: number | null) {
      state.activePeerId = peerId;
    }
  },
  actions: {
    updateServerUrl({ commit }, rawUrl: string): string {
      const normalized = setServerUrl(rawUrl);
      commit('SET_SERVER_URL', normalized);
      logger.info('store', 'update_server_url', '已更新服务器地址', { server_url: normalized });
      return normalized;
    },
    restoreDefaultServerUrl({ commit }): string {
      const def = resetServerUrl();
      commit('SET_SERVER_URL', def);
      return def;
    },
    async register({ commit }, payload: RegisterPayload): Promise<UserProfile> {
      const res = await registerAccount(payload);
      commit('SET_AUTH_SESSION', res);
      logger.info('store', 'register', '账号注册并登录成功', { user_id: res.user.id });
      return res.user;
    },
    async login({ commit }, payload: LoginPayload): Promise<UserProfile> {
      const res = await loginAccount(payload);
      commit('SET_AUTH_SESSION', res);
      logger.info('store', 'login', '账号登录成功', { user_id: res.user.id });
      return res.user;
    },
    async restoreSession({ commit, state }): Promise<boolean> {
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
        logger.warn('store', 'restore_session', '恢复会话失败，已清除本地登录态', undefined, err);
        commit('CLEAR_SESSION');
        commit('SET_INITIALIZED', true);
        return false;
      }
    },
    async updateProfile({ commit }, payload: UpdateProfilePayload): Promise<UserProfile> {
      const updated = await updateMyProfile(payload);
      commit('SET_USER', updated);
      logger.info('store', 'update_profile', '个人资料更新成功', { user_id: updated.id });
      return updated;
    },
    async loadWorkspaceData({ commit, state }): Promise<void> {
      const userId = state.user?.id;
      if (!userId) return;

      const dao = getConversationDAO(userId);
      const contacts = await fetchContacts();
      commit('SET_CONTACTS', contacts);

      await dao.syncExistingPeerProfiles(contacts);
      const conversations = await dao.listSorted();
      commit('SET_CONVERSATIONS', conversations);
      logger.info('store', 'load_workspace', '已加载联系人与本地会话列表', {
        contact_count: contacts.length,
        conversation_count: conversations.length
      });
    },
    async addContactAndOpen({ commit, state }, payload: AddContactPayload): Promise<ContactItem> {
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
      commit('SET_ACTIVE_PEER_ID', item.peer_id);

      logger.info('store', 'add_contact', '已添加联系人并打开会话', { peer_id: item.peer_id });
      return item;
    },
    async openConversationForContact({ commit, state }, contact: ContactItem): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      await dao.upsertFromContact(contact, false);
      await dao.setUnreadCount(contact.peer_id, 0);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      commit('SET_ACTIVE_PEER_ID', contact.peer_id);
    },
    async selectConversation({ commit, state }, peerId: number | null): Promise<void> {
      commit('SET_ACTIVE_PEER_ID', peerId);
      if (peerId !== null) {
        const dao = getConversationDAO(state.user?.id);
        await dao.setUnreadCount(peerId, 0);
        const sorted = await dao.listSorted();
        commit('SET_CONVERSATIONS', sorted);
      }
    },
    async togglePinConversation({ commit, state }, peerId: number): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      const pinned = await dao.togglePin(peerId);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      logger.info('store', 'toggle_pin', '已切换会话置顶状态', { peer_id: peerId, pinned });
    },
    async toggleMuteConversation({ commit, state }, peerId: number): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      const muted = await dao.toggleMute(peerId);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      logger.info('store', 'toggle_mute', '已切换会话免打扰状态', { peer_id: peerId, muted });
    },
    async deleteLocalConversation({ commit, state }, peerId: number): Promise<void> {
      const dao = getConversationDAO(state.user?.id);
      await dao.deleteLocal(peerId);
      const sorted = await dao.listSorted();
      commit('SET_CONVERSATIONS', sorted);
      if (state.activePeerId === peerId) {
        commit('SET_ACTIVE_PEER_ID', null);
      }
      logger.info('store', 'delete_local_conversation', '已删除本地会话记录', { peer_id: peerId });
    },
    async setContactBlocked(
      { commit, state },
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
      logger.info('store', 'set_contact_blocked', '已更新联系人拉黑状态', {
        peer_id: payload.peerId,
        blocked: payload.blocked
      });
      return updated;
    },
    async removeContact({ commit, state }, peerId: number): Promise<void> {
      await deleteContact(peerId);
      commit(
        'SET_CONTACTS',
        state.contacts.filter((c) => c.peer_id !== peerId)
      );
      logger.info('store', 'remove_contact', '已移除联系人', { peer_id: peerId });
    },
    async logout({ commit, state }, options?: { clearLocalRecords?: boolean }): Promise<void> {
      const userId = state.user?.id;
      commit('CLEAR_SESSION');
      if (options?.clearLocalRecords) {
        try {
          await deleteChatLocalDB(userId);
          logger.info('store', 'logout', '已清除本地加密聊天记录数据库');
        } catch (err) {
          logger.warn('store', 'logout', '清除本地数据库失败', undefined, err);
        }
      }
      logger.info('store', 'logout', '用户已安全退出登录');
    }
  }
});
