<template>
  <section class="chat-pane">
    <div v-if="!conversation" class="pane-empty">
      <div class="empty-card">
        <h2>CipherChat</h2>
        <p>从左侧选择一个会话，或点击「+ 添加」通过精确用户名发起 1v1 端对端加密聊天。</p>
      </div>
    </div>

    <template v-else>
      <header class="pane-header">
        <div class="pane-header-left">
          <button
            type="button"
            class="mobile-back-btn"
            aria-label="返回会话列表"
            @click="$emit('back')"
          >
            ←
          </button>
          <div class="peer-avatar">{{ peerInitial }}</div>
          <div class="peer-meta">
            <div class="peer-name">{{ conversation.peerNickname || conversation.peerUsername }}</div>
            <div class="peer-handle">@{{ conversation.peerUsername }}</div>
          </div>
        </div>

        <div class="pane-header-actions">
          <el-button size="small" plain @click="handleTogglePin">
            {{ conversation.pinned ? '取消置顶' : '置顶' }}
          </el-button>
          <el-button size="small" plain @click="handleToggleMute">
            {{ conversation.muted ? '取消静音' : '静音' }}
          </el-button>
          <el-button
            size="small"
            :type="blocked ? 'success' : 'danger'"
            plain
            @click="handleToggleBlock"
          >
            {{ blocked ? '解除拉黑' : '拉黑' }}
          </el-button>
        </div>
      </header>

      <el-alert
        v-if="blocked"
        title="你已拉黑该用户，对方发送的消息将被服务端直接丢弃。"
        type="error"
        :closable="false"
        show-icon
        class="blocked-banner"
      />

      <div class="pane-body">
        <div class="placeholder-box">
          <h3>已建立会话：{{ conversation.peerNickname }}</h3>
          <p>
            会话偏好（置顶：{{ conversation.pinned ? '是' : '否' }}，静音：{{
              conversation.muted ? '是' : '否'
            }}，拉黑：{{ blocked ? '是' : '否' }}）已持久化存储。
          </p>
          <p class="sub-note">
            实时 WebSocket 1v1 消息收发与离线队列将在模块 3 接入，Signal 端对端加密将在模块 4 接入。
          </p>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useStore } from 'vuex';
import { ElMessage } from 'element-plus';
import { extractApiErrorMessage } from '@/api/http';
import type { LocalConversation } from '@/types/contact';

const props = defineProps<{
  conversation: LocalConversation | null;
}>();

defineEmits<{
  (e: 'back'): void;
}>();

const store = useStore();

const peerInitial = computed(() => {
  const src = props.conversation?.peerNickname || props.conversation?.peerUsername || '?';
  return src.slice(0, 1).toUpperCase();
});

const blocked = computed(() => {
  if (!props.conversation) return false;
  const getter = store.getters.isPeerBlocked as (id: number) => boolean;
  return getter(props.conversation.peerId);
});

async function handleTogglePin(): Promise<void> {
  if (!props.conversation) return;
  await store.dispatch('togglePinConversation', props.conversation.peerId);
}

async function handleToggleMute(): Promise<void> {
  if (!props.conversation) return;
  await store.dispatch('toggleMuteConversation', props.conversation.peerId);
}

async function handleToggleBlock(): Promise<void> {
  if (!props.conversation) return;
  try {
    const next = !blocked.value;
    await store.dispatch('setContactBlocked', {
      peerId: props.conversation.peerId,
      blocked: next
    });
    ElMessage.success(next ? '已拉黑该用户' : '已解除拉黑');
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, '更新拉黑状态失败'));
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.chat-pane {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: @bg-page;
}

.pane-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.empty-card {
  max-width: 380px;
  text-align: center;
  color: @text-secondary;

  h2 {
    margin: 0 0 8px;
    font-size: 20px;
    color: @text-primary;
  }

  p {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
  }
}

.pane-header {
  height: 60px;
  padding: 0 16px;
  background-color: @bg-surface;
  border-bottom: 1px solid @border-color;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pane-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.mobile-back-btn {
  display: none;
  border: 1px solid @border-color;
  background: transparent;
  border-radius: @radius-sm;
  padding: 4px 10px;
  cursor: pointer;
  color: @text-primary;
  font-size: 15px;
}

.peer-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background-color: #334155;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.peer-meta {
  min-width: 0;
}

.peer-name {
  font-size: 15px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.peer-handle {
  font-size: 12px;
  color: @text-muted;
}

.pane-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.blocked-banner {
  border-radius: 0;
}

.pane-body {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.placeholder-box {
  max-width: 440px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-md;
  padding: 24px;
  text-align: center;

  h3 {
    margin: 0 0 10px;
    font-size: 16px;
    color: @text-primary;
  }

  p {
    margin: 0 0 8px;
    font-size: 13px;
    color: @text-secondary;
    line-height: 1.6;
  }

  .sub-note {
    margin-bottom: 0;
    color: @text-muted;
  }
}

@media (max-width: 767px) {
  .mobile-back-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .pane-header {
    padding: 0 10px;
  }

  .pane-header-actions {
    gap: 4px;
  }
}
</style>
