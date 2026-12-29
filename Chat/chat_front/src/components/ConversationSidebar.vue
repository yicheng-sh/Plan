<template>
  <aside class="sidebar">
    <header class="sidebar-header">
      <el-dropdown trigger="click" @command="$emit('account-command', $event)">
        <button type="button" class="self-trigger" :title="t('menu.settings')">
          <UserAvatar
            :src="currentUser?.avatar_url"
            :name="currentUser?.nickname || currentUser?.username"
            :seed="currentUser?.id"
            :size="38"
          />
          <span class="self-info">
            <span class="self-name">{{ currentUser?.nickname || currentUser?.username }}</span>
            <span class="self-handle">@{{ currentUser?.username }}</span>
          </span>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="profile">
              <span class="sidebar-menu-row">
                <ChatIcon name="user" :size="15" />
                <span>{{ t('menu.profile') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="password">
              <span class="sidebar-menu-row">
                <ChatIcon name="key" :size="15" />
                <span>{{ t('menu.password') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="backup">
              <span class="sidebar-menu-row is-verified">
                <ChatIcon name="shield-e2ee" :size="15" />
                <span>{{ t('menu.backup') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="privacy">
              <span class="sidebar-menu-row">
                <ChatIcon name="shield-verified" :size="15" />
                <span>{{ t('menu.privacy') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="settings">
              <span class="sidebar-menu-row">
                <ChatIcon name="more-horizontal" :size="15" />
                <span>{{ t('menu.settings') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item v-if="privacySettings.lockEnabled" command="lock_now">
              <span class="sidebar-menu-row">
                <ChatIcon name="shield-e2ee" :size="15" />
                <span>{{ t('menu.lockNow') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item divided command="logout">
              <span class="sidebar-menu-row is-danger">
                <ChatIcon name="log-out" :size="15" />
                <span>{{ t('menu.logout') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="delete_account">
              <span class="sidebar-menu-row is-danger">
                <ChatIcon name="trash" :size="15" />
                <span>{{ t('menu.deleteAccount') }}</span>
              </span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>

      <div class="header-actions">
        <button
          v-if="privacySettings.lockEnabled"
          type="button"
          class="add-icon-btn"
          data-testid="sidebar-lock-now-btn"
          :aria-label="t('sidebar.lockNowTip')"
          :title="t('sidebar.lockNowTip')"
          @click="$emit('account-command', 'lock_now')"
        >
          <ChatIcon name="lock" :size="18" />
        </button>
        <button
          type="button"
          class="add-icon-btn"
          data-testid="sidebar-my-qr-btn"
          :aria-label="t('addContact.qrBtnTip')"
          :title="t('addContact.qrBtnTip')"
          @click="$emit('open-my-qr')"
        >
          <ChatIcon name="qr-code" :size="18" />
        </button>
        <button
          type="button"
          class="add-icon-btn"
          data-testid="add-contact-btn"
          :aria-label="t('sidebar.addBtn')"
          :title="t('sidebar.addBtn')"
          @click="$emit('open-add-contact')"
        >
          <ChatIcon name="plus" :size="20" />
        </button>
      </div>
    </header>

    <!-- 本地零知识全局搜索 -->
    <div class="sidebar-search">
      <div class="search-capsule">
        <ChatIcon name="search" :size="15" class="search-icon" />
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          type="text"
          class="search-input"
          data-testid="global-search-input"
          :placeholder="t('sidebar.searchPlaceholder')"
          :aria-label="t('sidebar.searchPlaceholder')"
          @keydown="onSearchInputKeydown"
        >
        <button
          v-if="searchQuery"
          type="button"
          class="search-clear-btn"
          :aria-label="t('common.close')"
          @click="clearSearch"
        >
          <ChatIcon name="x" :size="14" />
        </button>
        <kbd v-else class="search-kbd" aria-hidden="true">⌘K</kbd>
      </div>
    </div>

    <!-- 搜索结果视图（纯本地 IndexedDB）与常规导航平滑过渡 -->
    <Transition name="panel-fade" mode="out-in">
      <div v-if="isSearchActive" key="search-results" class="list-scroll">
        <div class="search-zk-note">{{ t('sidebar.searchZeroKnowledgeHint') }}</div>
        <div v-if="searchResults.length === 0" class="empty-state">
          <span class="empty-emblem" aria-hidden="true">
            <ChatIcon name="search" :size="20" />
          </span>
          <p>{{ t('sidebar.searchEmpty') }}</p>
        </div>
        <div
          v-for="(item, resultIdx) in searchResults"
          :key="item.id"
          class="conv-item search-result-item"
          :class="{ active: resultIdx === activeSearchIdx }"
          data-testid="global-search-result-row"
          @mouseenter="activeSearchIdx = resultIdx"
          @click="handleOpenSearchResult(item)"
        >
          <UserAvatar
            :src="peerAvatarOf(item.peerId)"
            :name="peerDisplayName(item.peerId)"
            :seed="item.peerId"
            :saved="isSelfPeer(item.peerId)"
            :size="40"
          />
          <div class="item-body">
            <div class="item-top-row">
              <span class="item-name">{{ peerDisplayName(item.peerId) }}</span>
              <span class="item-time">{{ formatTimestamp(item.createdAt) }}</span>
            </div>
            <div class="item-bottom-row">
              <span class="item-preview search-snippet">
                <template v-for="(seg, idx) in splitHighlight(resultSourceText(item), searchQuery)" :key="idx">
                  <mark v-if="seg.match" class="search-mark">{{ seg.text }}</mark>
                  <span v-else>{{ seg.text }}</span>
                </template>
              </span>
            </div>
          </div>
        </div>

        <!-- 显式按需在服务器精确查找陌生人（绝不自动发请求） -->
        <div v-if="canOfferRemoteLookup" class="remote-lookup-box">
          <button
            v-if="!remoteUser && !remoteNotFound"
            type="button"
            class="remote-lookup-btn"
            data-testid="remote-lookup-btn"
            :disabled="remoteSearching"
            @click="handleExplicitRemoteLookup"
          >
            <ChatIcon name="user-plus" :size="16" class="remote-lookup-icon" />
            <span class="remote-lookup-copy">
              <span class="remote-lookup-title">
                {{
                  remoteSearching
                    ? t('common.loading')
                    : t('sidebar.remoteLookupAction', { username: trimmedSearchQuery })
                }}
              </span>
              <span class="remote-lookup-hint">{{ t('sidebar.remoteLookupHint') }}</span>
            </span>
          </button>

          <div v-else-if="remoteUser" class="remote-found-card" data-testid="remote-found-card">
            <UserAvatar
              :src="remoteUser.avatar_url"
              :name="remoteUser.nickname || remoteUser.username"
              :seed="remoteUser.id"
              :size="38"
            />
            <div class="remote-found-meta">
              <div class="item-name">{{ remoteUser.nickname || remoteUser.username }}</div>
              <div class="item-preview">@{{ remoteUser.username }}</div>
            </div>
            <button
              type="button"
              class="remote-add-pill"
              :disabled="remoteAdding"
              @click="handleAddRemoteUser"
            >
              {{
                isExistingContact(remoteUser.id)
                  ? t('addContact.sendMessage')
                  : t('addContact.sendRequest')
              }}
            </button>
          </div>

          <div v-else-if="remoteNotFound" class="remote-not-found">
            {{ t('sidebar.remoteLookupNotFound', { username: trimmedSearchQuery }) }}
          </div>
        </div>
      </div>

      <div v-else key="workspace-tabs" class="sidebar-workspace">
        <nav class="sidebar-tabs" aria-label="Tabs">
          <button
            type="button"
            class="tab-btn"
            :class="{ active: activeTab === 'chats' }"
            @click="activeTab = 'chats'"
          >
            <span>{{ t('sidebar.chatsTab', { count: peerConversations.length }) }}</span>
            <span
              v-if="totalUnreadChatsCount > 0"
              class="tab-badge tab-badge-primary"
              data-testid="chats-unread-badge"
            >
              {{ totalUnreadChatsCount > 99 ? '99+' : totalUnreadChatsCount }}
            </span>
          </button>
          <button
            type="button"
            class="tab-btn"
            :class="{ active: activeTab === 'contacts' }"
            data-testid="sidebar-contacts-tab"
            @click="activeTab = 'contacts'"
          >
            <span>{{ t('sidebar.contactsTab', { count: contacts.length }) }}</span>
            <span
              v-if="pendingIncomingRequests.length > 0"
              class="tab-badge"
              data-testid="contacts-request-badge"
            >
              {{ pendingIncomingRequests.length > 99 ? '99+' : pendingIncomingRequests.length }}
            </span>
          </button>
        </nav>

        <Transition name="panel-fade" mode="out-in">
          <!-- 会话列表 -->
          <div v-if="activeTab === 'chats'" key="tab-chats" class="list-scroll" @click="closeContextMenu">
            <!-- 顶部置顶专属入口：收藏夹 / Saved Messages（纯本地个人加密备忘） -->
            <div
              v-if="currentUser"
              class="saved-entry"
              :class="{ active: activePeerId === currentUser.id }"
              role="button"
              tabindex="0"
              data-testid="saved-messages-entry"
              @click="handleOpenSavedMessages"
              @keydown.enter.prevent="handleOpenSavedMessages"
            >
              <UserAvatar :saved="true" :size="44" />
              <div class="item-body">
                <div class="item-top-row">
                  <span class="item-name">{{ t('savedMessages.title') }}</span>
                  <span v-if="savedConversation?.lastMsgAt" class="item-time">
                    {{ formatTimestamp(savedConversation.lastMsgAt) }}
                  </span>
                </div>
                <div class="item-bottom-row">
                  <span class="item-preview">
                    {{ savedConversation?.lastMsgPreview || t('savedMessages.subtitle') }}
                  </span>
                </div>
              </div>
            </div>
            <div v-if="currentUser" class="sidebar-section-divider" aria-hidden="true" />

            <!-- 会话筛选胶囊：全部 / 仅未读 -->
            <div v-if="peerConversations.length > 0" class="chat-filter-bar" data-testid="sidebar-unread-filter">
              <button
                type="button"
                class="filter-chip"
                :class="{ active: chatFilter === 'all' }"
                data-testid="filter-all-btn"
                @click="chatFilter = 'all'"
              >
                {{ t('sidebar.filterAll') }}
              </button>
              <button
                type="button"
                class="filter-chip"
                :class="{ active: chatFilter === 'unread' }"
                data-testid="filter-unread-btn"
                @click="chatFilter = 'unread'"
              >
                <span>{{ t('sidebar.filterUnread') }}</span>
                <span v-if="anyUnreadChatsCount > 0" class="filter-chip-count">{{ anyUnreadChatsCount }}</span>
              </button>
            </div>

            <div v-if="peerConversations.length === 0" class="empty-state">
              <span class="empty-emblem" aria-hidden="true">
                <ChatIcon name="shield-e2ee" :size="21" />
              </span>
              <p>{{ t('sidebar.emptyChats') }}</p>
              <button type="button" class="empty-pill-cta" @click="$emit('open-add-contact')">
                <ChatIcon name="user-plus" :size="14" />
                <span>{{ t('sidebar.emptyChatsBtn') }}</span>
              </button>
            </div>

            <div
              v-else-if="displayedConversations.length === 0"
              class="empty-state compact-empty"
              data-testid="empty-unread-state"
            >
              <p>{{ t('sidebar.emptyUnreadFilter') }}</p>
              <button type="button" class="empty-pill-cta" @click="chatFilter = 'all'">
                <span>{{ t('sidebar.filterAll') }}</span>
              </button>
            </div>

            <TransitionGroup name="conv-reorder" tag="div" class="conv-list-group">
              <div
                v-for="conv in displayedConversations"
                :key="conv.peerId"
                class="conv-item"
                :class="{
                  active: activePeerId === conv.peerId,
                  pinned: conv.pinned
                }"
                role="button"
                tabindex="0"
                @click="handleSelectConversation(conv.peerId)"
                @keydown.enter.prevent="handleSelectConversation(conv.peerId)"
                @contextmenu.prevent="openContextMenu($event, conv)"
              >
                <UserAvatar
                  :src="conv.peerAvatar"
                  :name="conv.remark || conv.peerNickname || conv.peerUsername"
                  :seed="conv.peerId"
                  :size="44"
                  :online="isPeerOnline(conv.peerId)"
                  :verified="Boolean(conv.safetyVerifiedDigits)"
                />

                <div class="item-body">
                  <div class="item-top-row">
                    <span class="item-name">
                      {{ conv.remark || conv.peerNickname || conv.peerUsername }}
                    </span>
                    <span class="item-top-meta">
                      <ChatIcon
                        v-if="conv.muted"
                        name="bell-off"
                        :size="12"
                        class="mute-mini-icon"
                        :title="t('sidebar.mutedTag')"
                      />
                      <ChatIcon
                        v-if="conv.pinned"
                        name="pin"
                        :size="12"
                        class="pin-mini-icon"
                        :title="t('sidebar.pinnedTag')"
                      />
                      <span class="item-time">{{ formatTimestamp(conv.lastMsgAt) }}</span>
                    </span>
                  </div>

                  <div class="item-bottom-row">
                    <span class="item-preview">
                      <span v-if="isBlocked(conv.peerId)" class="tag-inline tag-blocked">{{ t('sidebar.blockedTag') }}</span>
                      <span
                        v-if="isPeerTyping(conv.peerId)"
                        class="typing-preview"
                        data-testid="sidebar-typing-preview"
                      >
                        {{ t('chat.typing') }}
                      </span>
                      <template v-else-if="activePeerId !== conv.peerId && conv.draftText && conv.draftText.trim()">
                        <span class="tag-draft">{{ t('sidebar.draftTag') }}</span>
                        {{ conv.draftText.trim().slice(0, 48) }}
                      </template>
                      <template v-else>
                        {{ conv.lastMsgPreview || t('sidebar.noMessages') }}
                      </template>
                    </span>
                    <span
                      v-if="conv.unreadCount > 0"
                      class="unread-badge"
                      :class="{ muted: conv.muted }"
                    >
                      {{ conv.unreadCount > 99 ? '99+' : conv.unreadCount }}
                    </span>
                    <span
                      v-else-if="conv.manualUnread"
                      class="unread-badge manual-dot"
                      :class="{ muted: conv.muted }"
                      data-testid="manual-unread-dot"
                      aria-label="Unread"
                    />
                  </div>
                </div>

                <div class="conv-more-wrap">
                  <el-dropdown
                    trigger="click"
                    @command="(cmd: string) => handleConvAction(cmd, conv)"
                  >
                    <button
                      type="button"
                      class="more-btn"
                      :aria-label="t('sidebar.convActions')"
                      @click.stop
                    >
                      <ChatIcon name="more-vertical" :size="16" />
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="toggle_unread">
                          {{ isConvUnread(conv) ? t('sidebar.markRead') : t('sidebar.markUnread') }}
                        </el-dropdown-item>
                        <el-dropdown-item command="pin">
                          {{ conv.pinned ? t('sidebar.unpin') : t('sidebar.pin') }}
                        </el-dropdown-item>
                        <el-dropdown-item command="mute">
                          {{ conv.muted ? t('sidebar.unmute') : t('sidebar.mute') }}
                        </el-dropdown-item>
                        <el-dropdown-item command="block">
                          {{ isBlocked(conv.peerId) ? t('sidebar.unblock') : t('sidebar.block') }}
                        </el-dropdown-item>
                        <el-dropdown-item divided command="delete">{{ t('sidebar.deleteLocal') }}</el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </div>
            </TransitionGroup>
          </div>

          <!-- 联系人列表 -->
          <div v-else key="tab-contacts" class="list-scroll">
            <!-- 新的好友申请审批区 -->
            <section
              v-if="pendingIncomingRequests.length > 0"
              class="friend-requests-section"
              data-testid="friend-requests-section"
            >
              <div class="section-mini-header">
                <span>{{ t('sidebar.friendRequestsTitle') }}</span>
                <span class="section-mini-count">{{ pendingIncomingRequests.length }}</span>
              </div>
              <TransitionGroup name="req-list" tag="div" class="req-list-wrap">
                <div
                  v-for="req in pendingIncomingRequests"
                  :key="req.id"
                  class="friend-request-card"
                  data-testid="friend-request-card"
                >
                  <UserAvatar
                    :src="req.avatar_url"
                    :name="req.nickname || req.username"
                    :seed="req.from_user_id"
                    :size="40"
                  />
                  <div class="req-body">
                    <div class="req-name">{{ req.nickname || req.username }}</div>
                    <div class="req-msg">
                      {{ req.message || t('sidebar.friendRequestNoMessage') }}
                    </div>
                    <div class="req-actions">
                      <button
                        type="button"
                        class="req-btn accept"
                        data-testid="accept-friend-request-btn"
                        :disabled="respondingRequestId === req.id"
                        @click="handleRespondRequest(req, 'accept')"
                      >
                        {{ t('sidebar.friendRequestAccept') }}
                      </button>
                      <button
                        type="button"
                        class="req-btn reject"
                        data-testid="reject-friend-request-btn"
                        :disabled="respondingRequestId === req.id"
                        @click="handleRespondRequest(req, 'reject')"
                      >
                        {{ t('sidebar.friendRequestReject') }}
                      </button>
                    </div>
                  </div>
                </div>
              </TransitionGroup>
            </section>

            <div v-if="contacts.length === 0 && pendingIncomingRequests.length === 0" class="empty-state">
              <span class="empty-emblem" aria-hidden="true">
                <ChatIcon name="user-plus" :size="20" />
              </span>
              <p>{{ t('sidebar.emptyContacts') }}</p>
              <button type="button" class="empty-pill-cta" @click="$emit('open-add-contact')">
                <ChatIcon name="plus" :size="14" />
                <span>{{ t('sidebar.emptyContactsBtn') }}</span>
              </button>
            </div>

            <div
              v-for="contact in contacts"
              :key="contact.peer_id"
              class="conv-item"
              :class="{ active: activePeerId === contact.peer_id }"
              @click="handleOpenContact(contact)"
            >
              <UserAvatar
                :src="contact.avatar_url"
                :name="contactDisplayName(contact)"
                :seed="contact.peer_id"
                :size="42"
                :online="isPeerOnline(contact.peer_id)"
              />

              <div class="item-body">
                <div class="item-top-row">
                  <span class="item-name">{{ contactDisplayName(contact) }}</span>
                  <span v-if="contact.status === 2" class="tag-inline tag-blocked">{{ t('sidebar.blockedTag') }}</span>
                </div>
                <div class="item-bottom-row">
                  <span class="item-preview">@{{ contact.username }}</span>
                </div>
              </div>

              <div class="conv-more-wrap">
                <el-dropdown
                  trigger="click"
                  @command="(cmd: string) => handleContactAction(cmd, contact)"
                >
                  <button type="button" class="more-btn" aria-label="Contact actions" @click.stop>
                    <ChatIcon name="more-vertical" :size="16" />
                  </button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item command="chat">{{ t('sidebar.openChat') }}</el-dropdown-item>
                      <el-dropdown-item command="block">
                        {{ contact.status === 2 ? t('sidebar.unblock') : t('sidebar.block') }}
                      </el-dropdown-item>
                      <el-dropdown-item divided command="remove">{{ t('sidebar.removeContact') }}</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>

    <!-- 侧边栏毛玻璃右键菜单（支持键盘上下键导航） -->
    <div
      v-if="contextMenu.visible && contextMenu.conv"
      ref="contextMenuRef"
      class="context-menu"
      :class="{ 'is-ready': contextMenu.ready }"
      role="menu"
      tabindex="-1"
      :style="{
        left: `${contextMenu.x}px`,
        top: `${contextMenu.y}px`,
        transformOrigin: `${contextMenu.originX} ${contextMenu.originY}`
      }"
      @click.stop
      @keydown="onSidebarMenuKeydown"
    >
      <button
        type="button"
        role="menuitem"
        class="ctx-item"
        data-testid="ctx-toggle-unread-btn"
        @click="runContextAction('toggle_unread')"
      >
        <ChatIcon name="eye" :size="15" />
        <span>{{ isConvUnread(contextMenu.conv) ? t('sidebar.markRead') : t('sidebar.markUnread') }}</span>
      </button>
      <button type="button" role="menuitem" class="ctx-item" @click="runContextAction('pin')">
        <ChatIcon name="pin" :size="15" />
        <span>{{ contextMenu.conv.pinned ? t('sidebar.unpin') : t('sidebar.pin') }}</span>
      </button>
      <button type="button" role="menuitem" class="ctx-item" @click="runContextAction('mute')">
        <ChatIcon :name="contextMenu.conv.muted ? 'bell' : 'bell-off'" :size="15" />
        <span>{{ contextMenu.conv.muted ? t('sidebar.unmute') : t('sidebar.mute') }}</span>
      </button>
      <button type="button" role="menuitem" class="ctx-item" @click="runContextAction('block')">
        <ChatIcon name="ban" :size="15" />
        <span>{{ isBlocked(contextMenu.conv.peerId) ? t('sidebar.unblock') : t('sidebar.block') }}</span>
      </button>
      <div class="ctx-divider" />
      <button type="button" role="menuitem" class="ctx-item danger" @click="runContextAction('delete')">
        <ChatIcon name="trash" :size="15" />
        <span>{{ t('sidebar.deleteLocal') }}</span>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { searchUserByExactUsername } from '@/api/contact';
import { extractApiErrorMessage } from '@/api/http';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import type { UserProfile } from '@/types/auth';
import {
  FRIEND_REQUEST_STATUS_PENDING,
  type ContactItem,
  type CreateFriendRequestResponse,
  type FriendRequestItem,
  type LocalConversation,
  type PublicUserSummary
} from '@/types/contact';
import type { LocalMessage, PeerPresence } from '@/types/message';
import { focusMenuContainer, handleContextMenuKeydown } from '@/utils/menuKeyboardNav';
import { logger } from '@/utils/logger';

defineEmits<{
  (e: 'open-add-contact'): void;
  (e: 'open-my-qr'): void;
  (e: 'account-command', command: string): void;
}>();

const { t } = useI18n();
const store = useStore();
const { settings: privacySettings } = usePrivacyGuard(false);
const activeTab = ref<'chats' | 'contacts'>('chats');
const chatFilter = ref<'all' | 'unread'>('all');

const USERNAME_LOOKUP_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

const searchInputRef = ref<HTMLInputElement | null>(null);
const searchQuery = ref('');
const searchResults = ref<LocalMessage[]>([]);
const activeSearchIdx = ref(0);
const remoteSearching = ref(false);
const remoteAdding = ref(false);
const remoteUser = ref<PublicUserSummary | null>(null);
const remoteNotFound = ref(false);
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const trimmedSearchQuery = computed(() => searchQuery.value.trim());
const isSearchActive = computed(() => trimmedSearchQuery.value.length > 0);

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);
const contacts = computed(() => store.state.contacts as ContactItem[]);
const pendingIncomingRequests = computed(() =>
  (store.state.incomingFriendRequests as FriendRequestItem[]).filter(
    (r) => r.status === FRIEND_REQUEST_STATUS_PENDING
  )
);
const respondingRequestId = ref<number | null>(null);
const conversations = computed(() => store.state.conversations as LocalConversation[]);
const savedConversation = computed(() =>
  currentUser.value ? conversations.value.find((c) => c.peerId === currentUser.value?.id) ?? null : null
);
const peerConversations = computed(() =>
  conversations.value.filter((c) => !currentUser.value || c.peerId !== currentUser.value.id)
);

function isConvUnread(conv: LocalConversation): boolean {
  return conv.unreadCount > 0 || Boolean(conv.manualUnread);
}

const anyUnreadChatsCount = computed(() =>
  peerConversations.value.filter((c) => isConvUnread(c)).length
);

const displayedConversations = computed(() =>
  chatFilter.value === 'unread'
    ? peerConversations.value.filter((c) => isConvUnread(c))
    : peerConversations.value
);

const totalUnreadChatsCount = computed(() =>
  peerConversations.value.reduce((sum, conv) => {
    if (conv.muted) return sum;
    if (conv.unreadCount > 0) return sum + conv.unreadCount;
    if (conv.manualUnread) return sum + 1;
    return sum;
  }, 0)
);
const activePeerId = computed(() => store.state.activePeerId as number | null);

function isPeerOnline(peerId: number): boolean {
  const getter = store.getters.peerPresence as
    | ((id: number) => PeerPresence | undefined)
    | undefined;
  if (typeof getter !== 'function') return false;
  const p = getter(peerId);
  return Boolean(p && !p.hidden && p.online);
}

function isPeerTyping(peerId: number): boolean {
  const getter = store.getters.isPeerTyping as ((id: number) => boolean) | undefined;
  if (typeof getter !== 'function') return false;
  return Boolean(getter(peerId));
}

const canOfferRemoteLookup = computed(() => {
  const q = trimmedSearchQuery.value;
  if (!USERNAME_LOOKUP_PATTERN.test(q)) return false;
  if (currentUser.value && q.toLowerCase() === currentUser.value.username.toLowerCase()) {
    return false;
  }
  return true;
});

function focusSearch(): void {
  searchInputRef.value?.focus();
  searchInputRef.value?.select();
}

function stepActiveConversation(delta: 1 | -1): void {
  const orderedIds: number[] = [];
  if (currentUser.value && savedConversation.value) {
    orderedIds.push(currentUser.value.id);
  }
  for (const c of displayedConversations.value) {
    orderedIds.push(c.peerId);
  }
  if (orderedIds.length === 0) return;

  const curIdx = activePeerId.value !== null ? orderedIds.indexOf(activePeerId.value) : -1;
  const nextIdx =
    curIdx < 0
      ? delta > 0
        ? 0
        : orderedIds.length - 1
      : (curIdx + delta + orderedIds.length) % orderedIds.length;
  const targetPeerId = orderedIds[nextIdx];
  if (currentUser.value && targetPeerId === currentUser.value.id) {
    void handleOpenSavedMessages();
  } else {
    void handleSelectConversation(targetPeerId);
  }
}

function onSearchInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.key === 'Process' || event.keyCode === 229) return;

  if (event.key === 'Escape') {
    if (searchQuery.value) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
    } else {
      searchInputRef.value?.blur();
    }
    return;
  }

  if (!isSearchActive.value) return;

  if (event.key === 'ArrowDown' && searchResults.value.length > 0) {
    event.preventDefault();
    activeSearchIdx.value = (activeSearchIdx.value + 1) % searchResults.value.length;
  } else if (event.key === 'ArrowUp' && searchResults.value.length > 0) {
    event.preventDefault();
    activeSearchIdx.value =
      (activeSearchIdx.value - 1 + searchResults.value.length) % searchResults.value.length;
  } else if (event.key === 'Enter') {
    const selected = searchResults.value[activeSearchIdx.value];
    if (selected) {
      event.preventDefault();
      void handleOpenSearchResult(selected);
    } else if (canOfferRemoteLookup.value && !remoteUser.value) {
      event.preventDefault();
      void handleExplicitRemoteLookup();
    }
  }
}

defineExpose({ focusSearch, stepActiveConversation });

const MENU_EDGE_PADDING = 12;
const contextMenuRef = ref<HTMLElement | null>(null);
const contextMenu = reactive<{
  visible: boolean;
  ready: boolean;
  x: number;
  y: number;
  originX: 'left' | 'right';
  originY: 'top' | 'bottom';
  conv: LocalConversation | null;
}>({
  visible: false,
  ready: false,
  x: 0,
  y: 0,
  originX: 'left',
  originY: 'top',
  conv: null
});

function isSelfPeer(peerId: number): boolean {
  return Boolean(currentUser.value && peerId === currentUser.value.id);
}

function peerAvatarOf(peerId: number): string {
  if (currentUser.value && peerId === currentUser.value.id) {
    return currentUser.value.avatar_url || '';
  }
  const conv = conversations.value.find((c) => c.peerId === peerId);
  if (conv?.peerAvatar) return conv.peerAvatar;
  const contact = contacts.value.find((c) => c.peer_id === peerId);
  return contact?.avatar_url || '';
}

function peerRemarkOf(peerId: number): string {
  const getter = store.getters.peerRemark as ((id: number) => string) | undefined;
  if (typeof getter === 'function') {
    const r = getter(peerId);
    if (r) return r;
  }
  const conv = conversations.value.find((c) => c.peerId === peerId);
  return conv?.remark || '';
}

function contactDisplayName(contact: ContactItem): string {
  return peerRemarkOf(contact.peer_id) || contact.nickname || contact.username;
}

function peerDisplayName(peerId: number): string {
  if (currentUser.value && peerId === currentUser.value.id) {
    return t('savedMessages.title');
  }
  const remark = peerRemarkOf(peerId);
  if (remark) return remark;
  const conv = conversations.value.find((c) => c.peerId === peerId);
  if (conv) return conv.peerNickname || conv.peerUsername;
  const contact = contacts.value.find((c) => c.peer_id === peerId);
  if (contact) return contact.nickname || contact.username;
  return `#${peerId}`;
}

function resultSourceText(msg: LocalMessage): string {
  if (msg.plaintextPayload.text) return msg.plaintextPayload.text;
  if (msg.plaintextPayload.media?.name) return msg.plaintextPayload.media.name;
  return '';
}

function splitHighlight(source: string, query: string): Array<{ text: string; match: boolean }> {
  const needle = query.trim();
  if (!needle) return [{ text: source, match: false }];
  const lowerSrc = source.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const idx = lowerSrc.indexOf(lowerNeedle);
  if (idx < 0) return [{ text: source.slice(0, 80), match: false }];

  const start = Math.max(0, idx - 18);
  const end = Math.min(source.length, idx + needle.length + 36);
  const snippet = (start > 0 ? '…' : '') + source.slice(start, end) + (end < source.length ? '…' : '');
  const relIdx = snippet.toLowerCase().indexOf(lowerNeedle);
  if (relIdx < 0) return [{ text: snippet, match: false }];
  return [
    { text: snippet.slice(0, relIdx), match: false },
    { text: snippet.slice(relIdx, relIdx + needle.length), match: true },
    { text: snippet.slice(relIdx + needle.length), match: false }
  ];
}

function clearSearch(): void {
  searchQuery.value = '';
  searchResults.value = [];
  activeSearchIdx.value = 0;
  remoteUser.value = null;
  remoteNotFound.value = false;
}

function isExistingContact(userId: number): boolean {
  return contacts.value.some((c) => c.peer_id === userId);
}

async function handleExplicitRemoteLookup(): Promise<void> {
  const username = trimmedSearchQuery.value;
  if (!canOfferRemoteLookup.value || remoteSearching.value) return;
  remoteSearching.value = true;
  remoteUser.value = null;
  remoteNotFound.value = false;
  try {
    const found = await searchUserByExactUsername(username);
    if (trimmedSearchQuery.value === username) {
      remoteUser.value = found;
    }
  } catch {
    if (trimmedSearchQuery.value === username) {
      remoteNotFound.value = true;
    }
  } finally {
    remoteSearching.value = false;
  }
}

async function handleAddRemoteUser(): Promise<void> {
  if (!remoteUser.value || remoteAdding.value) return;
  const target = remoteUser.value;
  remoteAdding.value = true;
  try {
    const existing = contacts.value.find((c) => c.peer_id === target.id);
    if (existing) {
      await store.dispatch('openConversationForContact', existing);
    } else {
      const res = (await store.dispatch('sendFriendRequest', {
        to_user_id: target.id
      })) as CreateFriendRequestResponse;
      if (res.auto_accepted) {
        ElMessage.success(t('addContact.requestAutoAccepted'));
      } else {
        ElMessage.success(
          t('addContact.requestSentSuccess', { name: target.nickname || target.username })
        );
      }
    }
    clearSearch();
    activeTab.value = 'chats';
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('addContact.addFailed')));
  } finally {
    remoteAdding.value = false;
  }
}

async function handleRespondRequest(
  req: FriendRequestItem,
  action: 'accept' | 'reject'
): Promise<void> {
  if (respondingRequestId.value !== null) return;
  respondingRequestId.value = req.id;
  try {
    await store.dispatch('respondToFriendRequest', { requestId: req.id, action });
    if (action === 'accept') {
      ElMessage.success(
        t('sidebar.friendRequestAccepted', { name: req.nickname || req.username })
      );
      activeTab.value = 'chats';
    } else {
      ElMessage.info(t('sidebar.friendRequestRejected'));
    }
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('common.operationFailed')));
  } finally {
    respondingRequestId.value = null;
  }
}

async function handleOpenSearchResult(msg: LocalMessage): Promise<void> {
  clearSearch();
  await store.dispatch('jumpToSearchResult', {
    peerId: msg.peerId,
    messageId: msg.id
  });
}

watch(searchQuery, (val) => {
  remoteUser.value = null;
  remoteNotFound.value = false;
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  const trimmed = val.trim();
  if (!trimmed) {
    searchResults.value = [];
    return;
  }
  searchDebounceTimer = setTimeout(() => {
    void (async () => {
      const results = (await store.dispatch('searchLocalMessages', {
        query: trimmed,
        limit: 50
      })) as LocalMessage[];
      if (searchQuery.value.trim() === trimmed) {
        searchResults.value = results;
        activeSearchIdx.value = 0;
      }
    })();
  }, 200);
});

function isBlocked(peerId: number): boolean {
  const getter = store.getters.isPeerBlocked as (id: number) => boolean;
  return getter(peerId);
}

function formatTimestamp(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

async function openContextMenu(event: MouseEvent, conv: LocalConversation): Promise<void> {
  const clickX = event.clientX;
  const clickY = event.clientY;
  contextMenu.conv = conv;
  contextMenu.ready = false;
  contextMenu.visible = true;
  contextMenu.x = clickX;
  contextMenu.y = clickY;
  contextMenu.originX = 'left';
  contextMenu.originY = 'top';

  await nextTick();
  if (!contextMenu.visible || contextMenu.conv?.peerId !== conv.peerId) {
    return;
  }

  const menuEl = contextMenuRef.value;
  const rect = menuEl?.getBoundingClientRect();
  const width = rect && rect.width > 0 ? rect.width : 196;
  const height = rect && rect.height > 0 ? rect.height : 188;

  if (clickY + height > window.innerHeight - MENU_EDGE_PADDING) {
    contextMenu.y = Math.max(MENU_EDGE_PADDING, clickY - height);
    contextMenu.originY = 'bottom';
  } else {
    contextMenu.y = Math.max(
      MENU_EDGE_PADDING,
      Math.min(clickY, window.innerHeight - height - MENU_EDGE_PADDING)
    );
    contextMenu.originY = 'top';
  }

  if (clickX + width > window.innerWidth - MENU_EDGE_PADDING) {
    contextMenu.x = Math.max(MENU_EDGE_PADDING, clickX - width);
    contextMenu.originX = 'right';
  } else {
    contextMenu.x = Math.max(
      MENU_EDGE_PADDING,
      Math.min(clickX, window.innerWidth - width - MENU_EDGE_PADDING)
    );
    contextMenu.originX = 'left';
  }

  contextMenu.ready = true;
  focusMenuContainer(menuEl);
}

function onSidebarMenuKeydown(event: KeyboardEvent): void {
  handleContextMenuKeydown(event, contextMenuRef.value, closeContextMenu);
}

function closeContextMenu(): void {
  contextMenu.visible = false;
  contextMenu.ready = false;
  contextMenu.conv = null;
}

async function runContextAction(cmd: string): Promise<void> {
  const conv = contextMenu.conv;
  closeContextMenu();
  if (conv) {
    await handleConvAction(cmd, conv);
  }
}

async function handleSelectConversation(peerId: number): Promise<void> {
  closeContextMenu();
  await store.dispatch('selectConversation', peerId);
}

async function handleOpenSavedMessages(): Promise<void> {
  closeContextMenu();
  await store.dispatch('openSavedMessages');
}

async function handleOpenContact(contact: ContactItem): Promise<void> {
  await store.dispatch('openConversationForContact', contact);
  activeTab.value = 'chats';
}

async function handleConvAction(cmd: string, conv: LocalConversation): Promise<void> {
  try {
    if (cmd === 'toggle_unread') {
      await store.dispatch('setConversationManualUnread', {
        peerId: conv.peerId,
        manualUnread: !isConvUnread(conv)
      });
    } else if (cmd === 'pin') {
      await store.dispatch('togglePinConversation', conv.peerId);
    } else if (cmd === 'mute') {
      await store.dispatch('toggleMuteConversation', conv.peerId);
    } else if (cmd === 'block') {
      const nextBlocked = !isBlocked(conv.peerId);
      await store.dispatch('setContactBlocked', {
        peerId: conv.peerId,
        blocked: nextBlocked
      });
      ElMessage.success(nextBlocked ? t('sidebar.blockedSuccess') : t('sidebar.unblockedSuccess'));
    } else if (cmd === 'delete') {
      await ElMessageBox.confirm(
        t('sidebar.deleteConvConfirm', {
          name: conv.remark || conv.peerNickname || conv.peerUsername
        }),
        t('sidebar.deleteConvTitle'),
        { confirmButtonText: t('common.delete'), cancelButtonText: t('common.cancel'), type: 'warning' }
      );
      await store.dispatch('deleteLocalConversation', conv.peerId);
      ElMessage.success(t('sidebar.deleteConvSuccess'));
    }
  } catch (err) {
    if (err === 'cancel' || err === 'close') return;
    ElMessage.error(extractApiErrorMessage(err, t('common.operationFailed')));
    logger.warn('sidebar', 'conv_action', '会话操作失败', { cmd, peer_id: conv.peerId }, err);
  }
}

async function handleContactAction(cmd: string, contact: ContactItem): Promise<void> {
  try {
    if (cmd === 'chat') {
      await handleOpenContact(contact);
    } else if (cmd === 'block') {
      const nextBlocked = contact.status !== 2;
      await store.dispatch('setContactBlocked', {
        peerId: contact.peer_id,
        blocked: nextBlocked
      });
      ElMessage.success(nextBlocked ? t('sidebar.blockedSuccess') : t('sidebar.unblockedSuccess'));
    } else if (cmd === 'remove') {
      await ElMessageBox.confirm(
        t('sidebar.removeContactConfirm', { name: contactDisplayName(contact) }),
        t('sidebar.removeContactTitle'),
        {
          confirmButtonText: t('common.confirm'),
          cancelButtonText: t('common.cancel'),
          type: 'warning'
        }
      );
      await store.dispatch('removeContact', contact.peer_id);
      ElMessage.success(t('sidebar.removeContactSuccess'));
    }
  } catch (err) {
    if (err === 'cancel' || err === 'close') return;
    ElMessage.error(extractApiErrorMessage(err, t('common.operationFailed')));
    logger.warn('sidebar', 'contact_action', '联系人操作失败', { cmd, peer_id: contact.peer_id }, err);
  }
}

onMounted(() => {
  window.addEventListener('click', closeContextMenu);
});

onBeforeUnmount(() => {
  window.removeEventListener('click', closeContextMenu);
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.sidebar {
  width: 312px;
  flex-shrink: 0;
  height: 100%;
  background-color: @bg-surface;
  border-right: 1px solid @border-color;
  display: flex;
  flex-direction: column;
  position: relative;
}

.sidebar-header {
  min-height: calc(60px + env(safe-area-inset-top));
  padding: env(safe-area-inset-top) 12px 0 14px;
  border-bottom: 1px solid @border-color;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.self-trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  background: transparent;
  border: none;
  padding: 5px 8px 5px 4px;
  border-radius: @radius-md;
  cursor: pointer;
  min-width: 0;
  text-align: left;
  outline: none;
  transition: background-color 0.14s ease;

  &:hover {
    background-color: @bg-hover;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.sidebar-menu-row {
  display: inline-flex;
  align-items: center;
  gap: 9px;

  &.is-verified {
    color: @verified-color;
  }

  &.is-danger {
    color: @danger-color;
  }
}

.self-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.self-name {
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 156px;
}

.self-handle {
  font-size: 11.5px;
  color: @text-muted;
}

.header-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  margin-left: 5px;
  border-radius: 999px;
  background-color: @danger-color;
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  animation: badge-pop 240ms @ease-spring both;

  &.tab-badge-primary {
    background-color: @accent-color;
  }
}

.sidebar-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.req-list-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.req-list-enter-active,
.req-list-leave-active {
  transition:
    opacity @dur-base @ease-out-expo,
    transform @dur-base @ease-out-expo;
}

.req-list-enter-from,
.req-list-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.97);
}

.req-list-move {
  transition: transform @dur-base @ease-out-expo;
}

.panel-fade-enter-active {
  transition:
    opacity @dur-fast @ease-out-expo,
    transform @dur-fast @ease-out-expo;
}

.panel-fade-leave-active {
  transition: opacity 110ms ease;
}

.panel-fade-enter-from {
  opacity: 0;
  transform: translateY(3px);
}

.panel-fade-leave-to {
  opacity: 0;
}

@keyframes badge-pop {
  from {
    opacity: 0;
    transform: scale(0.65);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.friend-requests-section {
  padding: 6px 8px 10px;
  margin-bottom: 6px;
  border-bottom: 1px solid @border-subtle;
}

.section-mini-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px 8px;
  font-size: 11.5px;
  font-weight: 700;
  color: @text-secondary;
  letter-spacing: 0.02em;
}

.section-mini-count {
  padding: 1px 7px;
  border-radius: 999px;
  background-color: @danger-soft;
  color: @danger-color;
  font-size: 11px;
  font-weight: 700;
}

.friend-request-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px;
  border-radius: @radius-md;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
}

.req-body {
  flex: 1;
  min-width: 0;
}

.req-name {
  font-size: 13.5px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.req-msg {
  margin-top: 2px;
  font-size: 12px;
  color: @text-secondary;
  line-height: 1.4;
  word-break: break-word;
}

.req-actions {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.req-btn {
  border: none;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    opacity @dur-fast ease,
    background-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &.accept {
    background-color: @accent-color;
    color: #ffffff;

    &:hover:not(:disabled) {
      background-color: @accent-hover;
    }
  }

  &.reject {
    background-color: @bg-surface;
    color: @text-secondary;
    border: 1px solid @border-color;

    &:hover:not(:disabled) {
      background-color: @bg-hover;
      color: @text-primary;
    }
  }

  &:active:not(:disabled) {
    transform: scale(0.95);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.add-icon-btn {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: @text-secondary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    background-color: @bg-hover;
    color: @accent-color;
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.sidebar-search {
  padding: 8px 10px 4px;
}

.search-capsule {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 11px;
  border-radius: 999px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;

  &:focus-within {
    border-color: @accent-color;
    background-color: @bg-surface;
    box-shadow: 0 0 0 3px @accent-soft;
  }
}

.search-kbd {
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 600;
  color: @text-muted;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: 6px;
  padding: 1px 5px;
  line-height: 1.4;
  flex-shrink: 0;
  user-select: none;
}

.search-icon {
  color: @text-muted;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: @text-primary;
  outline: none;

  &::placeholder {
    color: @text-muted;
  }
}

.search-clear-btn {
  position: relative;
  border: none;
  background: transparent;
  color: @text-muted;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border-radius: 50%;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.search-zk-note {
  padding: 4px 10px 8px;
  font-size: 11px;
  color: @text-muted;
}

.search-mark {
  background-color: rgba(43, 130, 230, 0.22);
  color: @text-primary;
  border-radius: 3px;
  padding: 0 2px;
}

.remote-lookup-box {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid @border-subtle;
}

.remote-lookup-btn {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: @radius-md;
  border: 1px dashed @border-color;
  background-color: @bg-subtle;
  color: @text-primary;
  text-align: left;
  cursor: pointer;
  transition: border-color @dur-fast ease, background-color @dur-fast ease;

  &:hover:not(:disabled) {
    border-color: @accent-color;
    background-color: @bg-hover;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.65;
    cursor: wait;
  }
}

.remote-lookup-icon {
  color: @accent-color;
  margin-top: 2px;
}

.remote-lookup-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.remote-lookup-title {
  font-size: 13px;
  font-weight: 600;
  color: @accent-color;
  word-break: break-all;
}

.remote-lookup-hint {
  font-size: 11px;
  color: @text-muted;
}

.remote-found-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border-radius: @radius-md;
  background-color: @bg-subtle;
  border: 1px solid @border-color;
}

.remote-found-meta {
  flex: 1;
  min-width: 0;
}

.remote-add-pill {
  border: none;
  background-color: @accent-color;
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color @dur-fast ease, transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @accent-hover;
  }

  &:active:not(:disabled) {
    transform: scale(0.96);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.remote-not-found {
  padding: 10px 12px;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  font-size: 12px;
  color: @text-muted;
  text-align: center;
}

.sidebar-tabs {
  display: flex;
  margin: 8px 10px 6px;
  padding: 3px;
  gap: 4px;
  border-radius: 12px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
}

.tab-btn {
  flex: 1;
  border: none;
  background: transparent;
  padding: 6px 10px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
  color: @text-secondary;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.16s ease,
    transform @dur-fast @ease-spring;

  &:hover {
    color: @text-primary;
  }

  &:active {
    transform: scale(0.97);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.active {
    background-color: @seg-active-bg;
    color: @text-primary;
    box-shadow: @seg-active-shadow;
  }
}

.list-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 4px 8px 10px;
}

.empty-state {
  padding: 36px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  color: @text-muted;
  font-size: 13px;

  p {
    margin: 0 0 14px;
    line-height: 1.5;
  }
}

.empty-emblem {
  width: 44px;
  height: 44px;
  margin-bottom: 11px;
  border-radius: 14px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  color: @text-muted;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.empty-pill-cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(59, 130, 246, 0.24);
  background-color: @accent-soft;
  color: @accent-color;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    border-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    background-color: @accent-color;
    color: #ffffff;
    border-color: transparent;
  }

  &:active {
    transform: scale(0.96);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.conv-list-group {
  position: relative;
}

.conv-reorder-move {
  transition: transform 210ms @ease-out-expo;
}

.conv-reorder-enter-active {
  transition:
    opacity 180ms @ease-out-expo,
    transform 180ms @ease-out-expo;
}

.conv-reorder-leave-active {
  position: absolute;
  left: 0;
  right: 0;
  pointer-events: none;
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.conv-reorder-enter-from {
  opacity: 0;
  transform: translateY(-6px);
}

.conv-reorder-leave-to {
  opacity: 0;
  transform: scale(0.98);
}

.saved-entry,
.conv-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 10px 12px;
  margin-bottom: 2px;
  border-radius: @radius-md;
  cursor: pointer;
  contain: layout style;
  transition:
    background-color @dur-fast ease,
    transform 120ms @ease-spring,
    box-shadow @dur-fast ease;

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: -2px;
  }

  &::before {
    content: '';
    position: absolute;
    left: 2px;
    top: 10px;
    bottom: 10px;
    width: 3px;
    border-radius: 999px;
    background-color: @accent-color;
    opacity: 0;
    transform: scaleY(0.4);
    transition:
      opacity @dur-fast ease,
      transform @dur-base @ease-spring;
  }

  &.pinned {
    background-color: @bg-pinned;
  }

  &:hover {
    background-color: @bg-hover;

    .more-btn {
      opacity: 1;
    }
  }

  &:active {
    transform: scale(0.992);
  }

  &.active {
    background-color: @bg-active;
    box-shadow: inset 0 0 0 1px rgba(37, 99, 235, 0.14);

    &::before {
      opacity: 1;
      transform: scaleY(1);
    }
  }
}

.saved-entry {
  margin-bottom: 2px;
}

.sidebar-section-divider {
  height: 1px;
  margin: 4px 12px 6px;
  background-color: @border-subtle;
}

.chat-filter-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px 6px;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid @border-subtle;
  background-color: @bg-subtle;
  color: @text-secondary;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    border-color @dur-fast ease;

  &:hover {
    color: @text-primary;
    background-color: @bg-hover;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.active {
    background-color: @accent-soft;
    border-color: rgba(59, 130, 246, 0.25);
    color: @accent-color;
  }
}

.filter-chip-count {
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.compact-empty {
  padding: 24px 14px;
}

.item-body {
  flex: 1;
  min-width: 0;
}

.item-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 4px;
}

.item-name {
  font-size: 14.5px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-top-meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  transition: opacity @dur-fast ease;
}

.pin-mini-icon,
.mute-mini-icon {
  color: @text-muted;
  opacity: 0.76;
}

.item-time {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: @text-muted;
  flex-shrink: 0;
}

.item-bottom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.item-preview {
  font-size: 13px;
  color: @text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag-inline {
  display: inline-block;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background-color: @bg-subtle;
  color: @text-secondary;
  margin-right: 4px;

  &.tag-blocked {
    background-color: rgba(220, 38, 38, 0.15);
    color: @danger-color;
  }
}

.tag-draft {
  color: @danger-color;
  font-weight: 600;
  margin-right: 4px;
}

.typing-preview {
  color: @accent-color;
  font-weight: 500;
}

.unread-badge {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background-color: @accent-color;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  animation: badge-pop 240ms @ease-spring both;

  &.muted {
    background-color: @text-muted;
  }

  &.manual-dot {
    min-width: 10px;
    width: 10px;
    height: 10px;
    padding: 0;
  }
}

.conv-more-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.more-btn {
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: @text-muted;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease, background-color 0.12s ease, color 0.12s ease;

  &:hover {
    background-color: @bg-subtle;
    color: @text-primary;
    opacity: 1;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

@media (min-width: 768px) {
  .conv-more-wrap {
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    z-index: 4;
    opacity: 0;
    pointer-events: none;
    border-radius: 999px;
    background: @bg-elevated;
    box-shadow: @bubble-shadow;
    border: 1px solid @glass-border;
    transition: opacity @dur-fast ease;
  }

  .conv-item:hover .conv-more-wrap,
  .conv-item:focus-within .conv-more-wrap {
    opacity: 1;
    pointer-events: auto;
  }

  .conv-item:hover .item-top-meta,
  .conv-item:focus-within .item-top-meta,
  .conv-item:hover .unread-badge,
  .conv-item:focus-within .unread-badge {
    opacity: 0;
  }

  .conv-more-wrap .more-btn {
    opacity: 1;
  }
}

.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 184px;
  background: @glass-bg;
  backdrop-filter: blur(22px) saturate(180%);
  -webkit-backdrop-filter: blur(22px) saturate(180%);
  border: 1px solid @glass-border;
  border-radius: 16px;
  padding: 5px;
  box-shadow: @elevated-shadow;
  display: flex;
  flex-direction: column;
  gap: 2px;
  visibility: hidden;
  opacity: 0;
  transform: scale(0.94);
  outline: none;

  &.is-ready {
    visibility: visible;
    opacity: 1;
    transform: scale(1);
    transition:
      transform 170ms @ease-spring,
      opacity 150ms ease;
  }
}

.ctx-divider {
  height: 1px;
  background-color: @glass-border;
  margin: 4px 8px;
}

.ctx-item {
  display: flex;
  align-items: center;
  gap: 9px;
  border: none;
  background: transparent;
  text-align: left;
  padding: 8px 11px;
  font-size: 13px;
  font-weight: 500;
  color: @text-primary;
  border-radius: 10px;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, transform 0.12s @ease-spring;

  &:hover,
  &:focus-visible {
    background-color: @bg-hover;
    outline: none;
  }

  &:active {
    transform: scale(0.985);
  }

  &.danger {
    color: @danger-color;

    &:hover {
      background-color: @danger-soft;
    }
  }
}

@media (max-width: 767px) {
  .sidebar {
    width: 100%;
    border-right: none;
  }

  .search-kbd {
    display: none;
  }

  .more-btn {
    opacity: 1;
  }
}
</style>
