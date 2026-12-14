<template>
  <section
    class="chat-window"
    @dragover.prevent="handleDragOver"
    @dragleave.prevent="handleDragLeave"
    @drop.prevent="handleDropFile"
  >
    <div v-if="isDragActive && conversation" class="drop-overlay">
      松开以客户端 AES-256-GCM 加密发送图片或文件（≤ 50 MB）
    </div>
    <div v-if="!conversation" class="pane-empty">
      <div class="empty-card">
        <h2>CipherChat</h2>
        <p>从左侧选择一个会话，或点击「+ 添加」通过精确用户名发起 1v1 加密聊天。</p>
      </div>
    </div>

    <template v-else>
      <header class="chat-header">
        <div class="header-left">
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
            <div class="peer-status" :class="{ typing: isPeerTyping }">
              {{ statusSubtitle }}
            </div>
          </div>
        </div>

        <div class="header-actions">
          <el-dropdown trigger="click" @command="handleBurnSelect">
            <el-button
              size="small"
              :type="conversation.burnTtlSeconds > 0 ? 'warning' : 'default'"
              plain
            >
              🔥 {{ conversation.burnTtlSeconds > 0 ? formatBurnDuration(conversation.burnTtlSeconds) : '阅后即焚' }}
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item
                  v-for="opt in BURN_DURATION_OPTIONS"
                  :key="opt.seconds"
                  :command="opt.seconds"
                  :class="{ 'is-active-burn': conversation.burnTtlSeconds === opt.seconds }"
                >
                  {{ opt.label }}
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button size="small" plain @click="safetyDrawerVisible = true">
            安全码
          </el-button>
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

      <div v-if="wsState !== 'connected'" class="ws-banner">
        {{ wsState === 'connecting' ? '正在连接实时消息通道...' : '连接已断开，正在自动重连...' }}
      </div>

      <el-alert
        v-if="blocked"
        title="你已拉黑该用户，对方发送的消息将被服务端直接丢弃。"
        type="error"
        :closable="false"
        show-icon
        class="blocked-banner"
      />

      <!-- 消息滚动区 -->
      <div ref="messageListRef" class="message-list" @click="closeMsgContextMenu">
        <div v-if="messages.length === 0" class="empty-messages">
          开始和 {{ conversation.peerNickname || conversation.peerUsername }} 的 1v1 对话
        </div>

        <div
          v-for="msg in messages"
          :key="msg.id"
          :ref="(el) => setMessageEl(msg.id, el as HTMLElement | null)"
          class="msg-row"
          :class="[
            msg.direction === 'out' ? 'is-out' : 'is-in',
            { 'is-highlighted': highlightedMsgId === msg.id }
          ]"
        >
          <div v-if="msg.contentType === 'system'" class="system-warning-pill">
            {{ msg.plaintextPayload.text }}
          </div>

          <div v-else-if="msg.status === 'revoked'" class="revoked-pill">
            {{ msg.direction === 'out' ? '你撤回了一条消息' : '对方撤回了一条消息' }}
          </div>

          <div
            v-else
            class="bubble-wrap"
            @contextmenu.prevent="openMsgContextMenu($event, msg)"
          >
            <div class="msg-bubble">
              <button
                v-if="msg.replyToId"
                type="button"
                class="reply-quote"
                @click="jumpToMessage(msg.replyToId)"
              >
                <span class="quote-author">{{ getQuotedAuthor(msg.replyToId) }}</span>
                <span class="quote-text">{{ getQuotedSnippet(msg.replyToId) }}</span>
              </button>

              <MediaMessageBubble
                v-if="msg.contentType === 'image' || msg.contentType === 'file'"
                :message="msg"
                @open-lightbox="handleOpenLightbox"
              />
              <div v-else class="msg-text">{{ msg.plaintextPayload.text }}</div>

              <div class="msg-meta">
                <span
                  v-if="msg.burnTtlSeconds > 0"
                  class="burn-pill"
                  :class="{ armed: msg.burnAt !== null }"
                  :title="msg.burnAt !== null ? '已读倒计时销毁中' : '对方已读后开始倒计时销毁'"
                >
                  🔥 {{ formatBurnRemaining(msg.burnAt, msg.burnTtlSeconds, burnNowTick) }}
                </span>
                <span class="msg-time">{{ formatMsgTime(msg.createdAt) }}</span>
                <span v-if="msg.direction === 'out'" class="msg-status" :class="`st-${msg.status}`">
                  <button
                    v-if="msg.status === 'failed'"
                    type="button"
                    class="retry-btn"
                    @click.stop="handleRetry(msg)"
                  >
                    发送失败 · 点击重发
                  </button>
                  <template v-else>{{ statusText(msg.status) }}</template>
                </span>
              </div>
            </div>

            <div class="hover-actions">
              <button type="button" class="action-chip" title="引用回复" @click="startReply(msg)">
                回复
              </button>
              <button type="button" class="action-chip" title="复制文本" @click="copyMessage(msg)">
                复制
              </button>
              <button type="button" class="action-chip" title="转发" @click="openForward(msg)">
                转发
              </button>
              <button
                v-if="msg.direction === 'out'"
                type="button"
                class="action-chip danger"
                title="双向撤回（无时间限制）"
                @click="handleRevoke(msg)"
              >
                撤回
              </button>
              <button
                type="button"
                class="action-chip"
                title="仅删除本机记录"
                @click="handleLocalDelete(msg)"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 回复预览条 -->
      <div v-if="replyTarget" class="reply-bar">
        <div class="reply-bar-info">
          <span class="reply-bar-label">
            回复 {{ replyTarget.direction === 'out' ? '自己' : conversation.peerNickname }}：
          </span>
          <span class="reply-bar-text">{{ replyTarget.plaintextPayload.text }}</span>
        </div>
        <button type="button" class="reply-cancel" @click="replyTarget = null">✕</button>
      </div>

      <!-- 待发送加密附件预览条 -->
      <div v-if="pendingFile" class="attachment-bar">
        <div class="attachment-info">
          <span class="attachment-name">
            {{ isPendingImage ? '🖼️' : '📄' }} {{ pendingFile.name }}（{{ formatFileSize(pendingFile.size) }}）
          </span>
          <div v-if="isPendingImage" class="attachment-options">
            <el-checkbox v-model="pendingViewOnce" size="small">单次查看（阅后即焚）</el-checkbox>
            <el-checkbox v-model="pendingCompress" size="small">压缩图片</el-checkbox>
          </div>
          <el-progress v-if="uploadingMedia" :percentage="uploadProgress" :stroke-width="5" />
        </div>
        <div class="attachment-actions">
          <el-button size="small" :disabled="uploadingMedia" @click="clearPendingFile">取消</el-button>
          <el-button size="small" type="primary" :loading="uploadingMedia" @click="handleSendMedia">
            加密发送
          </el-button>
        </div>
      </div>

      <!-- 输入区 -->
      <footer class="composer">
        <input
          ref="fileInputRef"
          type="file"
          class="hidden-file-input"
          @change="handleFileInputChange"
        >
        <button
          type="button"
          class="emoji-trigger"
          title="发送加密图片或文件（≤ 50 MB）"
          aria-label="发送加密图片或文件"
          @click="triggerFilePicker"
        >
          📎
        </button>

        <el-popover placement="top-start" :width="280" trigger="click">
          <template #reference>
            <button type="button" class="emoji-trigger" title="插入表情" aria-label="插入表情">
              😊
            </button>
          </template>
          <div class="emoji-grid">
            <button
              v-for="emoji in EMOJI_LIST"
              :key="emoji"
              type="button"
              class="emoji-cell"
              @click="appendEmoji(emoji)"
            >
              {{ emoji }}
            </button>
          </div>
        </el-popover>

        <div class="composer-input-wrap">
          <textarea
            ref="textareaRef"
            v-model="draftText"
            class="composer-textarea"
            rows="2"
            :maxlength="MAX_TEXT_LEN"
            placeholder="输入消息（Enter 发送，Shift+Enter 换行，支持粘贴/拖拽图片与文件）"
            @input="handleDraftInput"
            @keydown="handleKeydown"
            @paste="handlePaste"
          />
          <span v-if="draftText.length > 3500" class="char-counter">
            {{ draftText.length }} / {{ MAX_TEXT_LEN }}
          </span>
        </div>

        <el-button
          type="primary"
          :disabled="!canSend"
          @click="handleSend"
        >
          发送
        </el-button>
      </footer>

      <!-- 消息右键菜单 -->
      <div
        v-if="msgMenu.visible && msgMenu.msg"
        class="context-menu"
        :style="{ left: `${msgMenu.x}px`, top: `${msgMenu.y}px` }"
        @click.stop
      >
        <button type="button" class="ctx-item" @click="runMsgMenu('reply')">引用回复</button>
        <button type="button" class="ctx-item" @click="runMsgMenu('copy')">复制文本</button>
        <button type="button" class="ctx-item" @click="runMsgMenu('forward')">转发给联系人</button>
        <button
          v-if="msgMenu.msg.direction === 'out'"
          type="button"
          class="ctx-item danger"
          @click="runMsgMenu('revoke')"
        >
          双向撤回
        </button>
        <button type="button" class="ctx-item" @click="runMsgMenu('delete')">删除本地消息</button>
      </div>

      <ForwardDialog v-model="forwardDialogVisible" @select="handleForwardToContact" />
      <SessionDetailsDrawer
        v-model="safetyDrawerVisible"
        :conversation="conversation"
      />
      <MediaLightbox
        :visible="lightbox.visible"
        :image-url="lightbox.url"
        :file-name="lightbox.fileName"
        :view-once="lightbox.viewOnce"
        @close="handleCloseLightbox"
      />
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { ElMessage, ElMessageBox } from 'element-plus';
import ForwardDialog from '@/components/ForwardDialog.vue';
import SessionDetailsDrawer from '@/components/SessionDetailsDrawer.vue';
import MediaMessageBubble from '@/components/MediaMessageBubble.vue';
import MediaLightbox from '@/components/MediaLightbox.vue';
import {
  formatFileSize,
  isImageMime,
  MAX_MEDIA_FILE_BYTES
} from '@/crypto/mediaCrypto';
import {
  BURN_DURATION_OPTIONS,
  formatBurnDuration,
  formatBurnRemaining,
  useBurnNowTick
} from '@/composables/useBurnTimer';
import { extractApiErrorMessage } from '@/api/http';
import type { ContactItem, LocalConversation } from '@/types/contact';
import type { LocalMessage, MessageStatus, PeerPresence, WSConnectionState } from '@/types/message';

const MAX_TEXT_LEN = 4000;
const TYPING_THROTTLE_MS = 3000;

const EMOJI_LIST = [
  '😀', '😂', '🥰', '😎', '🤔', '😅', '😭', '😡',
  '👍', '👎', '👏', '🙏', '🤝', '🎉', '🔥', '❤️',
  '✨', '💯', '🚀', '🔒', '🛡️', '📌', '⚡', '☕'
];

const props = defineProps<{
  conversation: LocalConversation | null;
}>();

defineEmits<{
  (e: 'back'): void;
}>();

const store = useStore();
const burnNowTick = useBurnNowTick();

const draftText = ref('');
const replyTarget = ref<LocalMessage | null>(null);
const forwardTarget = ref<LocalMessage | null>(null);
const forwardDialogVisible = ref(false);
const safetyDrawerVisible = ref(false);
const highlightedMsgId = ref<string | null>(null);

const messageListRef = ref<HTMLElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const messageEls = new Map<string, HTMLElement>();

const pendingFile = ref<File | null>(null);
const pendingViewOnce = ref(false);
const pendingCompress = ref(true);
const uploadingMedia = ref(false);
const uploadProgress = ref(0);
const isDragActive = ref(false);

const lightbox = reactive<{
  visible: boolean;
  url: string;
  fileName: string;
  viewOnce: boolean;
  message: LocalMessage | null;
}>({
  visible: false,
  url: '',
  fileName: '',
  viewOnce: false,
  message: null
});

const isPendingImage = computed(() =>
  Boolean(pendingFile.value && isImageMime(pendingFile.value.type))
);

let lastTypingSentAt = 0;
let typingStopTimer: ReturnType<typeof setTimeout> | null = null;
let highlightTimer: ReturnType<typeof setTimeout> | null = null;

const msgMenu = reactive<{
  visible: boolean;
  x: number;
  y: number;
  msg: LocalMessage | null;
}>({
  visible: false,
  x: 0,
  y: 0,
  msg: null
});

const wsState = computed(() => store.state.wsState as WSConnectionState);
const messages = computed(() => store.getters.activeMessages as LocalMessage[]);

const peerInitial = computed(() => {
  const src = props.conversation?.peerNickname || props.conversation?.peerUsername || '?';
  return src.slice(0, 1).toUpperCase();
});

const blocked = computed(() => {
  if (!props.conversation) return false;
  const getter = store.getters.isPeerBlocked as (id: number) => boolean;
  return getter(props.conversation.peerId);
});

const isPeerTyping = computed(() => {
  if (!props.conversation) return false;
  const getter = store.getters.isPeerTyping as (id: number) => boolean;
  return getter(props.conversation.peerId);
});

const peerPresence = computed((): PeerPresence | undefined => {
  if (!props.conversation) return undefined;
  const getter = store.getters.peerPresence as (id: number) => PeerPresence | undefined;
  return getter(props.conversation.peerId);
});

const statusSubtitle = computed(() => {
  if (!props.conversation) return '';
  if (isPeerTyping.value) return '对方正在输入...';
  const presence = peerPresence.value;
  if (!presence || presence.hidden) {
    return `@${props.conversation.peerUsername}`;
  }
  if (presence.online) return '在线';
  if (presence.last_seen > 0) {
    return `最后上线 ${formatMsgTime(presence.last_seen)}`;
  }
  return `@${props.conversation.peerUsername}`;
});

const canSend = computed(() => {
  const trimmed = draftText.value.trim();
  return Boolean(props.conversation && trimmed.length > 0 && trimmed.length <= MAX_TEXT_LEN);
});

function setMessageEl(id: string, el: HTMLElement | null): void {
  if (el) {
    messageEls.set(id, el);
  } else {
    messageEls.delete(id);
  }
}

function formatMsgTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function statusText(status: MessageStatus): string {
  switch (status) {
    case 'sending':
      return '发送中';
    case 'sent':
      return '✓';
    case 'delivered':
      return '✓✓';
    case 'read':
      return '已读';
    default:
      return '';
  }
}

function findMessageById(id: string): LocalMessage | undefined {
  return messages.value.find((m) => m.id === id);
}

function getQuotedAuthor(replyId: string): string {
  const target = findMessageById(replyId);
  if (!target) return '原消息';
  if (target.direction === 'out') return '我';
  return props.conversation?.peerNickname || props.conversation?.peerUsername || '对方';
}

function getQuotedSnippet(replyId: string): string {
  const target = findMessageById(replyId);
  if (!target) return '原消息已删除或不可用';
  if (target.status === 'revoked') return '消息已撤回';
  return target.plaintextPayload.text.slice(0, 60);
}

function jumpToMessage(targetId: string): void {
  const el = messageEls.get(targetId);
  if (!el) {
    ElMessage.info('原消息不在当前列表中');
    return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  highlightedMsgId.value = targetId;
  if (highlightTimer) clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => {
    highlightedMsgId.value = null;
  }, 1600);
}

function scrollToBottom(): void {
  void nextTick(() => {
    const el = messageListRef.value;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  });
}

function handleDraftInput(): void {
  if (!props.conversation) return;
  const now = Date.now();
  if (now - lastTypingSentAt >= TYPING_THROTTLE_MS) {
    lastTypingSentAt = now;
    void store.dispatch('sendTypingSignal', {
      peerId: props.conversation.peerId,
      isTyping: true
    });
  }
  if (typingStopTimer) clearTimeout(typingStopTimer);
  const peerId = props.conversation.peerId;
  typingStopTimer = setTimeout(() => {
    void store.dispatch('sendTypingSignal', { peerId, isTyping: false });
  }, TYPING_THROTTLE_MS);
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void handleSend();
  }
}

function appendEmoji(emoji: string): void {
  draftText.value += emoji;
  textareaRef.value?.focus();
}

function stageAttachmentFile(file: File): void {
  if (file.size <= 0) {
    ElMessage.warning('不能发送空文件');
    return;
  }
  if (file.size > MAX_MEDIA_FILE_BYTES - 64) {
    ElMessage.warning('单个文件大小不能超过 50 MB');
    return;
  }
  pendingFile.value = file;
  pendingViewOnce.value = false;
  pendingCompress.value = true;
}

function triggerFilePicker(): void {
  fileInputRef.value?.click();
}

function handleFileInputChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    stageAttachmentFile(file);
  }
  input.value = '';
}

function handleDragOver(): void {
  if (props.conversation) {
    isDragActive.value = true;
  }
}

function handleDragLeave(event: DragEvent): void {
  if (event.currentTarget === event.target) {
    isDragActive.value = false;
  }
}

function handleDropFile(event: DragEvent): void {
  isDragActive.value = false;
  if (!props.conversation) return;
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    stageAttachmentFile(file);
  }
}

function handlePaste(event: ClipboardEvent): void {
  if (!props.conversation) return;
  const items = event.clipboardData?.items;
  if (!items) return;
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].kind === 'file') {
      const file = items[i].getAsFile();
      if (file) {
        event.preventDefault();
        stageAttachmentFile(file);
        return;
      }
    }
  }
}

function clearPendingFile(): void {
  pendingFile.value = null;
  pendingViewOnce.value = false;
  uploadProgress.value = 0;
}

async function handleSendMedia(): Promise<void> {
  if (!props.conversation || !pendingFile.value || uploadingMedia.value) return;
  uploadingMedia.value = true;
  uploadProgress.value = 0;
  try {
    await store.dispatch('sendMediaMessage', {
      peerId: props.conversation.peerId,
      file: pendingFile.value,
      viewOnce: isPendingImage.value && pendingViewOnce.value,
      compressImage: isPendingImage.value && pendingCompress.value,
      replyToId: replyTarget.value?.id ?? null,
      onProgress: (pct: number) => {
        uploadProgress.value = pct;
      }
    });
    replyTarget.value = null;
    clearPendingFile();
    scrollToBottom();
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, '加密媒体上传失败'));
  } finally {
    uploadingMedia.value = false;
  }
}

function handleOpenLightbox(payload: {
  url: string;
  fileName: string;
  viewOnce: boolean;
  message: LocalMessage;
}): void {
  lightbox.visible = true;
  lightbox.url = payload.url;
  lightbox.fileName = payload.fileName;
  lightbox.viewOnce = payload.viewOnce;
  lightbox.message = payload.message;
}

async function handleCloseLightbox(): Promise<void> {
  const wasViewOnce = lightbox.viewOnce;
  const viewOnceUrl = lightbox.url;
  const targetMsg = lightbox.message;

  lightbox.visible = false;
  lightbox.url = '';
  lightbox.fileName = '';
  lightbox.viewOnce = false;
  lightbox.message = null;

  if (wasViewOnce) {
    if (viewOnceUrl) {
      URL.revokeObjectURL(viewOnceUrl);
    }
    if (targetMsg) {
      await store.dispatch('consumeViewOnceMessage', targetMsg);
    }
  }
}

async function handleSend(): Promise<void> {
  if (!props.conversation || !canSend.value) return;
  const text = draftText.value;
  const replyToId = replyTarget.value?.id ?? null;

  draftText.value = '';
  replyTarget.value = null;

  if (typingStopTimer) {
    clearTimeout(typingStopTimer);
    typingStopTimer = null;
  }
  void store.dispatch('sendTypingSignal', {
    peerId: props.conversation.peerId,
    isTyping: false
  });

  await store.dispatch('sendTextMessage', {
    peerId: props.conversation.peerId,
    text,
    replyToId
  });
  scrollToBottom();
}

async function handleRetry(msg: LocalMessage): Promise<void> {
  await store.dispatch('retryFailedMessage', msg);
}

function startReply(msg: LocalMessage): void {
  replyTarget.value = msg;
  textareaRef.value?.focus();
}

async function copyMessage(msg: LocalMessage): Promise<void> {
  try {
    await navigator.clipboard.writeText(msg.plaintextPayload.text);
    ElMessage.success('已复制到剪贴板');
  } catch {
    ElMessage.warning('浏览器拒绝访问剪贴板');
  }
}

function openForward(msg: LocalMessage): void {
  forwardTarget.value = msg;
  forwardDialogVisible.value = true;
}

async function handleForwardToContact(contact: ContactItem): Promise<void> {
  const msg = forwardTarget.value;
  forwardDialogVisible.value = false;
  forwardTarget.value = null;
  if (!msg) return;

  await store.dispatch('sendTextMessage', {
    peerId: contact.peer_id,
    text: msg.plaintextPayload.text
  });
  ElMessage.success(`已转发给 ${contact.nickname}`);
}

async function handleRevoke(msg: LocalMessage): Promise<void> {
  try {
    await ElMessageBox.confirm(
      '撤回后双方客户端都将物理清除该条消息内容（无时间限制）。确定撤回？',
      '双向撤回消息',
      { confirmButtonText: '撤回', cancelButtonText: '取消', type: 'warning' }
    );
    await store.dispatch('revokeMessage', msg);
    ElMessage.success('消息已撤回');
  } catch {
    // user cancelled
  }
}

async function handleLocalDelete(msg: LocalMessage): Promise<void> {
  await store.dispatch('deleteLocalMessage', msg);
  ElMessage.success('已删除本地消息');
}

function openMsgContextMenu(event: MouseEvent, msg: LocalMessage): void {
  msgMenu.visible = true;
  msgMenu.x = Math.min(event.clientX, window.innerWidth - 150);
  msgMenu.y = Math.min(event.clientY, window.innerHeight - 190);
  msgMenu.msg = msg;
}

function closeMsgContextMenu(): void {
  msgMenu.visible = false;
  msgMenu.msg = null;
}

async function runMsgMenu(action: string): Promise<void> {
  const msg = msgMenu.msg;
  closeMsgContextMenu();
  if (!msg) return;
  if (action === 'reply') startReply(msg);
  else if (action === 'copy') await copyMessage(msg);
  else if (action === 'forward') openForward(msg);
  else if (action === 'revoke') await handleRevoke(msg);
  else if (action === 'delete') await handleLocalDelete(msg);
}

async function handleBurnSelect(seconds: number): Promise<void> {
  if (!props.conversation || props.conversation.burnTtlSeconds === seconds) return;
  await store.dispatch('setConversationBurnTtl', {
    peerId: props.conversation.peerId,
    burnTtlSeconds: seconds
  });
}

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

watch(
  () => props.conversation?.peerId,
  () => {
    replyTarget.value = null;
    closeMsgContextMenu();
    scrollToBottom();
  }
);

watch(
  () => messages.value.length,
  () => {
    scrollToBottom();
  }
);

onMounted(() => {
  window.addEventListener('click', closeMsgContextMenu);
});

onBeforeUnmount(() => {
  window.removeEventListener('click', closeMsgContextMenu);
  if (typingStopTimer) clearTimeout(typingStopTimer);
  if (highlightTimer) clearTimeout(highlightTimer);
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.chat-window {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: @bg-page;
  position: relative;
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

.chat-header {
  height: 60px;
  padding: 0 16px;
  background-color: @bg-surface;
  border-bottom: 1px solid @border-color;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.header-left {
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

.peer-status {
  font-size: 12px;
  color: @text-muted;

  &.typing {
    color: @accent-color;
    font-weight: 500;
  }
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ws-banner {
  background-color: #fef3c7;
  color: #92400e;
  font-size: 12px;
  text-align: center;
  padding: 5px 12px;
  border-bottom: 1px solid #fde68a;
}

.blocked-banner {
  border-radius: 0;
}

.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.empty-messages {
  margin: auto;
  font-size: 13px;
  color: @text-muted;
}

.msg-row {
  display: flex;
  flex-direction: column;
  transition: background-color 0.25s ease;
  border-radius: @radius-sm;
  padding: 2px 4px;

  &.is-out {
    align-items: flex-end;
  }

  &.is-in {
    align-items: flex-start;
  }

  &.is-highlighted {
    background-color: #fef08a;
  }
}

.system-warning-pill {
  align-self: center;
  max-width: 85%;
  font-size: 12px;
  line-height: 1.5;
  color: #92400e;
  background-color: #fef3c7;
  border: 1px solid #fcd34d;
  padding: 6px 12px;
  border-radius: @radius-sm;
  text-align: center;
}

.revoked-pill {
  align-self: center;
  font-size: 12px;
  color: @text-muted;
  background-color: #e5e7eb;
  padding: 3px 10px;
  border-radius: 999px;
}

.bubble-wrap {
  max-width: min(72%, 560px);
  display: flex;
  flex-direction: column;
  gap: 4px;

  &:hover .hover-actions {
    opacity: 1;
    pointer-events: auto;
  }
}

.is-out .bubble-wrap {
  align-items: flex-end;
}

.msg-bubble {
  padding: 9px 12px;
  border-radius: 12px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  color: @text-primary;
  word-break: break-word;
}

.is-out .msg-bubble {
  background-color: #dbeafe;
  border-color: #bfdbfe;
}

.reply-quote {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  border: none;
  border-left: 3px solid @accent-color;
  background-color: rgba(255, 255, 255, 0.65);
  border-radius: 4px;
  padding: 4px 8px;
  margin-bottom: 6px;
  cursor: pointer;
  text-align: left;
}

.quote-author {
  font-size: 11px;
  font-weight: 600;
  color: @accent-color;
}

.quote-text {
  font-size: 12px;
  color: @text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.msg-text {
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
}

.msg-meta {
  margin-top: 4px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  font-size: 11px;
  color: @text-muted;
}

.burn-pill {
  font-size: 11px;
  color: #b45309;
  background-color: #fef3c7;
  padding: 1px 5px;
  border-radius: 999px;

  &.armed {
    color: @danger-color;
    background-color: #fee2e2;
    font-weight: 600;
  }
}

.msg-status.st-read {
  color: @accent-color;
  font-weight: 500;
}

.retry-btn {
  border: none;
  background: transparent;
  color: @danger-color;
  font-size: 11px;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}

.hover-actions {
  display: flex;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.action-chip {
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @text-secondary;
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  cursor: pointer;

  &:hover {
    background-color: @bg-subtle;
    color: @text-primary;
  }

  &.danger:hover {
    color: @danger-color;
    border-color: #fecaca;
  }
}

.reply-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 16px;
  background-color: @bg-surface;
  border-top: 1px solid @border-color;
  border-left: 3px solid @accent-color;
}

.reply-bar-info {
  min-width: 0;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reply-bar-label {
  font-weight: 600;
  color: @accent-color;
}

.reply-bar-text {
  color: @text-secondary;
}

.reply-cancel {
  border: none;
  background: transparent;
  color: @text-muted;
  cursor: pointer;
  font-size: 14px;
}

.drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 50;
  background-color: rgba(37, 99, 235, 0.14);
  border: 2px dashed @accent-color;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  font-weight: 600;
  color: @accent-color;
  pointer-events: none;
}

.hidden-file-input {
  display: none;
}

.attachment-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  background-color: @bg-surface;
  border-top: 1px solid @border-color;
}

.attachment-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.attachment-name {
  font-size: 13px;
  font-weight: 500;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attachment-options {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

.attachment-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.composer {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  padding: 10px 16px;
  background-color: @bg-surface;
  border-top: 1px solid @border-color;
  flex-shrink: 0;
}

.emoji-trigger {
  width: 36px;
  height: 36px;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  font-size: 18px;
  cursor: pointer;
  flex-shrink: 0;
}

.emoji-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
}

.emoji-cell {
  border: none;
  background: transparent;
  font-size: 20px;
  padding: 4px;
  border-radius: 6px;
  cursor: pointer;

  &:hover {
    background-color: @bg-subtle;
  }
}

.composer-input-wrap {
  flex: 1;
  position: relative;
}

.composer-textarea {
  width: 100%;
  resize: none;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.45;
  color: @text-primary;
  background-color: @bg-page;
  outline: none;

  &:focus {
    border-color: @accent-color;
    background-color: @bg-surface;
  }
}

.char-counter {
  position: absolute;
  right: 8px;
  bottom: 6px;
  font-size: 11px;
  color: @text-muted;
}

.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 140px;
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
  .mobile-back-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .chat-header {
    padding: 0 10px;
  }

  .message-list {
    padding: 12px;
  }

  .bubble-wrap {
    max-width: 86%;
  }

  .hover-actions {
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
