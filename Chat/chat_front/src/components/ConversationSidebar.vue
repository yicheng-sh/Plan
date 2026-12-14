<template>
  <aside class="sidebar">
    <header class="sidebar-header">
      <el-dropdown trigger="click" @command="$emit('account-command', $event)">
        <button type="button" class="self-trigger" title="账号与设置">
          <span class="self-avatar">{{ selfInitial }}</span>
          <span class="self-info">
            <span class="self-name">{{ currentUser?.nickname || currentUser?.username }}</span>
            <span class="self-handle">@{{ currentUser?.username }}</span>
          </span>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="profile">编辑个人资料</el-dropdown-item>
            <el-dropdown-item command="password">修改密码</el-dropdown-item>
            <el-dropdown-item command="backup">密钥备份与恢复</el-dropdown-item>
            <el-dropdown-item command="privacy">隐私与防窥设置</el-dropdown-item>
            <el-dropdown-item v-if="privacySettings.lockEnabled" command="lock_now">
              立即一键锁屏
            </el-dropdown-item>
            <el-dropdown-item divided command="logout">安全退出登录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>

      <el-button size="small" type="primary" plain @click="$emit('open-add-contact')">
        + 添加
      </el-button>
    </header>

    <nav class="sidebar-tabs" aria-label="视图切换">
      <button
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'chats' }"
        @click="activeTab = 'chats'"
      >
        会话 ({{ conversations.length }})
      </button>
      <button
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'contacts' }"
        @click="activeTab = 'contacts'"
      >
        联系人 ({{ contacts.length }})
      </button>
    </nav>

    <!-- 会话列表 -->
    <div v-if="activeTab === 'chats'" class="list-scroll" @click="closeContextMenu">
      <div v-if="conversations.length === 0" class="empty-state">
        <p>暂无会话</p>
        <el-button size="small" type="primary" plain @click="$emit('open-add-contact')">
          搜索用户名添加联系人
        </el-button>
      </div>

      <div
        v-for="conv in conversations"
        :key="conv.peerId"
        class="conv-item"
        :class="{
          active: activePeerId === conv.peerId,
          pinned: conv.pinned
        }"
        @click="handleSelectConversation(conv.peerId)"
        @contextmenu.prevent="openContextMenu($event, conv)"
      >
        <div class="item-avatar">{{ initialOf(conv.peerNickname || conv.peerUsername) }}</div>

        <div class="item-body">
          <div class="item-top-row">
            <span class="item-name">
              {{ conv.peerNickname || conv.peerUsername }}
            </span>
            <span class="item-time">{{ formatTimestamp(conv.lastMsgAt) }}</span>
          </div>

          <div class="item-bottom-row">
            <span class="item-preview">
              <span v-if="conv.pinned" class="tag-inline">置顶</span>
              <span v-if="conv.muted" class="tag-inline">静音</span>
              <span v-if="isBlocked(conv.peerId)" class="tag-inline tag-blocked">已拉黑</span>
              {{ conv.lastMsgPreview || '暂无消息' }}
            </span>
            <span
              v-if="conv.unreadCount > 0"
              class="unread-badge"
              :class="{ muted: conv.muted }"
            >
              {{ conv.unreadCount > 99 ? '99+' : conv.unreadCount }}
            </span>
          </div>
        </div>

        <el-dropdown
          trigger="click"
          @command="(cmd: string) => handleConvAction(cmd, conv)"
        >
          <button
            type="button"
            class="more-btn"
            aria-label="会话操作"
            @click.stop
          >
            ···
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="pin">
                {{ conv.pinned ? '取消置顶' : '置顶会话' }}
              </el-dropdown-item>
              <el-dropdown-item command="mute">
                {{ conv.muted ? '取消静音' : '静音免打扰' }}
              </el-dropdown-item>
              <el-dropdown-item command="block">
                {{ isBlocked(conv.peerId) ? '解除拉黑' : '拉黑对方' }}
              </el-dropdown-item>
              <el-dropdown-item divided command="delete">删除本地会话</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <!-- 联系人列表 -->
    <div v-else class="list-scroll">
      <div v-if="contacts.length === 0" class="empty-state">
        <p>还没有联系人</p>
        <el-button size="small" type="primary" plain @click="$emit('open-add-contact')">
          添加第一位联系人
        </el-button>
      </div>

      <div
        v-for="contact in contacts"
        :key="contact.peer_id"
        class="conv-item"
        :class="{ active: activePeerId === contact.peer_id }"
        @click="handleOpenContact(contact)"
      >
        <div class="item-avatar">{{ initialOf(contact.nickname || contact.username) }}</div>

        <div class="item-body">
          <div class="item-top-row">
            <span class="item-name">{{ contact.nickname }}</span>
            <span v-if="contact.status === 2" class="tag-inline tag-blocked">已拉黑</span>
          </div>
          <div class="item-bottom-row">
            <span class="item-preview">@{{ contact.username }}</span>
          </div>
        </div>

        <el-dropdown
          trigger="click"
          @command="(cmd: string) => handleContactAction(cmd, contact)"
        >
          <button type="button" class="more-btn" aria-label="联系人操作" @click.stop>···</button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="chat">打开会话</el-dropdown-item>
              <el-dropdown-item command="block">
                {{ contact.status === 2 ? '解除拉黑' : '拉黑对方' }}
              </el-dropdown-item>
              <el-dropdown-item divided command="remove">移除联系人</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <!-- 右键菜单 -->
    <div
      v-if="contextMenu.visible && contextMenu.conv"
      class="context-menu"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @click.stop
    >
      <button type="button" class="ctx-item" @click="runContextAction('pin')">
        {{ contextMenu.conv.pinned ? '取消置顶' : '置顶会话' }}
      </button>
      <button type="button" class="ctx-item" @click="runContextAction('mute')">
        {{ contextMenu.conv.muted ? '取消静音' : '静音免打扰' }}
      </button>
      <button type="button" class="ctx-item" @click="runContextAction('block')">
        {{ isBlocked(contextMenu.conv.peerId) ? '解除拉黑' : '拉黑对方' }}
      </button>
      <button type="button" class="ctx-item danger" @click="runContextAction('delete')">
        删除本地会话
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useStore } from 'vuex';
import { ElMessage, ElMessageBox } from 'element-plus';
import { extractApiErrorMessage } from '@/api/http';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import type { UserProfile } from '@/types/auth';
import type { ContactItem, LocalConversation } from '@/types/contact';
import { logger } from '@/utils/logger';

defineEmits<{
  (e: 'open-add-contact'): void;
  (e: 'account-command', command: string): void;
}>();

const store = useStore();
const { settings: privacySettings } = usePrivacyGuard(false);
const activeTab = ref<'chats' | 'contacts'>('chats');

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);
const contacts = computed(() => store.state.contacts as ContactItem[]);
const conversations = computed(() => store.state.conversations as LocalConversation[]);
const activePeerId = computed(() => store.state.activePeerId as number | null);

const selfInitial = computed(() =>
  initialOf(currentUser.value?.nickname || currentUser.value?.username || '?')
);

const contextMenu = reactive<{
  visible: boolean;
  x: number;
  y: number;
  conv: LocalConversation | null;
}>({
  visible: false,
  x: 0,
  y: 0,
  conv: null
});

function initialOf(text: string): string {
  return (text.trim() || '?').slice(0, 1).toUpperCase();
}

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

function openContextMenu(event: MouseEvent, conv: LocalConversation): void {
  contextMenu.visible = true;
  contextMenu.x = Math.min(event.clientX, window.innerWidth - 160);
  contextMenu.y = Math.min(event.clientY, window.innerHeight - 160);
  contextMenu.conv = conv;
}

function closeContextMenu(): void {
  contextMenu.visible = false;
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

async function handleOpenContact(contact: ContactItem): Promise<void> {
  await store.dispatch('openConversationForContact', contact);
  activeTab.value = 'chats';
}

async function handleConvAction(cmd: string, conv: LocalConversation): Promise<void> {
  try {
    if (cmd === 'pin') {
      await store.dispatch('togglePinConversation', conv.peerId);
    } else if (cmd === 'mute') {
      await store.dispatch('toggleMuteConversation', conv.peerId);
    } else if (cmd === 'block') {
      const nextBlocked = !isBlocked(conv.peerId);
      await store.dispatch('setContactBlocked', {
        peerId: conv.peerId,
        blocked: nextBlocked
      });
      ElMessage.success(nextBlocked ? '已拉黑该用户' : '已解除拉黑');
    } else if (cmd === 'delete') {
      await ElMessageBox.confirm(
        `确定删除与「${conv.peerNickname}」的本地会话吗？仅清除本机记录，不影响对方。`,
        '删除本地会话',
        { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
      );
      await store.dispatch('deleteLocalConversation', conv.peerId);
      ElMessage.success('已删除本地会话');
    }
  } catch (err) {
    if (err === 'cancel' || err === 'close') return;
    ElMessage.error(extractApiErrorMessage(err, '操作失败'));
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
      ElMessage.success(nextBlocked ? '已拉黑该用户' : '已解除拉黑');
    } else if (cmd === 'remove') {
      await ElMessageBox.confirm(`确定移除联系人「${contact.nickname}」吗？`, '移除联系人', {
        confirmButtonText: '移除',
        cancelButtonText: '取消',
        type: 'warning'
      });
      await store.dispatch('removeContact', contact.peer_id);
      ElMessage.success('已移除联系人');
    }
  } catch (err) {
    if (err === 'cancel' || err === 'close') return;
    ElMessage.error(extractApiErrorMessage(err, '联系人操作失败'));
    logger.warn('sidebar', 'contact_action', '联系人操作失败', { cmd, peer_id: contact.peer_id }, err);
  }
}

onMounted(() => {
  window.addEventListener('click', closeContextMenu);
});

onBeforeUnmount(() => {
  window.removeEventListener('click', closeContextMenu);
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.sidebar {
  width: 300px;
  flex-shrink: 0;
  height: 100%;
  background-color: @bg-surface;
  border-right: 1px solid @border-color;
  display: flex;
  flex-direction: column;
  position: relative;
}

.sidebar-header {
  height: 60px;
  padding: 0 12px;
  border-bottom: 1px solid @border-color;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.self-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  border: none;
  padding: 4px 6px;
  border-radius: @radius-sm;
  cursor: pointer;
  min-width: 0;
  text-align: left;

  &:hover {
    background-color: @bg-subtle;
  }
}

.self-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background-color: @accent-color;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.self-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.self-name {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 140px;
}

.self-handle {
  font-size: 11px;
  color: @text-muted;
}

.sidebar-tabs {
  display: flex;
  padding: 6px 10px;
  gap: 6px;
  border-bottom: 1px solid @border-color;
}

.tab-btn {
  flex: 1;
  border: none;
  background: transparent;
  padding: 6px 8px;
  border-radius: @radius-sm;
  font-size: 13px;
  color: @text-secondary;
  cursor: pointer;

  &.active {
    background-color: @bg-subtle;
    color: @text-primary;
    font-weight: 600;
  }
}

.list-scroll {
  flex: 1;
  overflow-y: auto;
}

.empty-state {
  padding: 40px 16px;
  text-align: center;
  color: @text-muted;
  font-size: 13px;

  p {
    margin: 0 0 12px;
  }
}

.conv-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  cursor: pointer;
  border-bottom: 1px solid #f3f4f6;
  transition: background-color 0.12s ease;

  &.pinned {
    background-color: #fafbfc;
  }

  &:hover {
    background-color: @bg-subtle;

    .more-btn {
      opacity: 1;
    }
  }

  &.active {
    background-color: #eff6ff;
  }
}

.item-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background-color: #334155;
  color: #ffffff;
  font-size: 15px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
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
  margin-bottom: 3px;
}

.item-name {
  font-size: 14px;
  font-weight: 500;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-time {
  font-size: 11px;
  color: @text-muted;
  flex-shrink: 0;
}

.item-bottom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.item-preview {
  font-size: 12px;
  color: @text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag-inline {
  display: inline-block;
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 4px;
  background-color: #e5e7eb;
  color: @text-secondary;
  margin-right: 4px;

  &.tag-blocked {
    background-color: #fee2e2;
    color: @danger-color;
  }
}

.unread-badge {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background-color: @danger-color;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  &.muted {
    background-color: @text-muted;
  }
}

.more-btn {
  border: none;
  background: transparent;
  color: @text-secondary;
  font-size: 14px;
  padding: 4px 6px;
  border-radius: 4px;
  cursor: pointer;
  opacity: 0.45;

  &:hover {
    background-color: #e5e7eb;
    opacity: 1;
  }
}

.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 144px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  padding: 4px;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
}

.ctx-item {
  border: none;
  background: transparent;
  text-align: left;
  padding: 8px 10px;
  font-size: 13px;
  color: @text-primary;
  border-radius: 4px;
  cursor: pointer;

  &:hover {
    background-color: @bg-subtle;
  }

  &.danger {
    color: @danger-color;
  }
}

@media (max-width: 767px) {
  .sidebar {
    width: 100%;
    border-right: none;
  }

  .more-btn {
    opacity: 1;
  }
}
</style>
