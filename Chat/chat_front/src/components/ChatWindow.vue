<template>
  <section
    class="chat-window"
    @dragover.prevent="handleDragOver"
    @dragleave.prevent="handleDragLeave"
    @drop.prevent="handleDropFile"
  >
    <div v-if="isDragActive && conversation" class="drop-overlay">
      {{ t('chat.dropHint') }}
    </div>
    <div v-if="!conversation" class="pane-empty">
      <div class="empty-card">
        <div class="empty-icon">
          <ChatIcon name="shield" :size="28" :stroke-width="1.6" />
        </div>
        <h2>{{ t('common.appName') }}</h2>
        <p>{{ t('chat.emptyHint') }}</p>
      </div>
    </div>

    <template v-else>
      <header class="chat-header">
        <div class="header-left">
          <button
            type="button"
            class="icon-btn mobile-back-btn"
            aria-label="Back"
            @click="$emit('back')"
          >
            <ChatIcon name="arrow-left" :size="20" />
          </button>
          <div class="peer-avatar">{{ peerInitial }}</div>
          <div class="peer-meta">
            <div class="peer-name">{{ conversation.peerNickname || conversation.peerUsername }}</div>
            <div class="peer-status" :class="{ typing: isPeerTyping, online: isPeerOnline }">
              {{ statusSubtitle }}
            </div>
          </div>
        </div>

        <div class="header-actions">
          <el-dropdown trigger="click" @command="handleBurnSelect">
            <button
              type="button"
              class="icon-btn burn-trigger-btn"
              :class="{ active: conversation.burnTtlSeconds > 0 }"
              data-testid="burn-header-btn"
              :aria-label="t('chat.burnBtn')"
              :title="
                conversation.burnTtlSeconds > 0
                  ? `${t('chat.burnBtn')}: ${burnShortLabel(conversation.burnTtlSeconds)}`
                  : t('chat.burnBtn')
              "
            >
              <ChatIcon name="flame" :size="20" />
              <span v-if="conversation.burnTtlSeconds > 0" class="burn-badge">
                {{ formatBurnCompact(conversation.burnTtlSeconds) }}
              </span>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item
                  v-for="opt in BURN_DURATION_OPTIONS"
                  :key="opt.seconds"
                  :command="opt.seconds"
                  :class="{ 'is-active-burn': conversation.burnTtlSeconds === opt.seconds }"
                >
                  <span class="burn-menu-row">
                    <span>{{ burnOptionLabel(opt.seconds) }}</span>
                    <span v-if="opt.seconds === DEFAULT_QUICK_BURN_SECONDS" class="burn-default-tag">
                      {{ t('burn.defaultTag') }}
                    </span>
                  </span>
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>

          <el-dropdown trigger="click" @command="handleMoreCommand">
            <button
              type="button"
              class="icon-btn"
              data-testid="more-menu-btn"
              :aria-label="t('chat.moreActions')"
              :title="t('chat.moreActions')"
            >
              <ChatIcon name="more-vertical" :size="20" />
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="search">
                  <span class="dropdown-item-row">
                    <ChatIcon name="search" :size="15" />
                    <span>{{ t('chat.searchInChat') }}</span>
                  </span>
                </el-dropdown-item>
                <el-dropdown-item command="pin">
                  <span class="dropdown-item-row">
                    <ChatIcon name="pin" :size="15" />
                    <span>{{ conversation.pinned ? t('chat.unpinShort') : t('chat.pinShort') }}</span>
                  </span>
                </el-dropdown-item>
                <el-dropdown-item command="mute">
                  <span class="dropdown-item-row">
                    <ChatIcon name="bell-off" :size="15" />
                    <span>{{ conversation.muted ? t('chat.unmuteShort') : t('chat.muteShort') }}</span>
                  </span>
                </el-dropdown-item>
                <el-dropdown-item command="safety">
                  <span class="dropdown-item-row">
                    <ChatIcon name="shield" :size="15" />
                    <span>{{ t('chat.safetyNumberBtn') }}</span>
                  </span>
                </el-dropdown-item>
                <el-dropdown-item divided command="block">
                  <span class="dropdown-item-row" :class="{ 'is-danger': !blocked }">
                    <ChatIcon name="ban" :size="15" />
                    <span>{{ blocked ? t('chat.unblockShort') : t('chat.blockShort') }}</span>
                  </span>
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <!-- 当前会话内零知识搜索栏（Cmd/Ctrl+K） -->
      <div v-if="inChatSearchOpen" class="inchat-search-bar">
        <ChatIcon name="search" :size="15" class="inchat-search-icon" />
        <input
          ref="inChatSearchInputRef"
          v-model="inChatSearchQuery"
          type="text"
          class="inchat-search-input"
          data-testid="inchat-search-input"
          :placeholder="t('chat.searchInChatPlaceholder')"
          @keydown.enter.prevent="stepInChatMatch(1)"
          @keydown.esc.prevent="closeInChatSearch"
        >
        <span v-if="inChatSearchQuery.trim()" class="inchat-search-count">
          {{
            inChatMatches.length > 0
              ? `${inChatMatchIndex + 1} / ${inChatMatches.length}`
              : t('chat.searchNoMatch')
          }}
        </span>
        <button
          type="button"
          class="icon-btn-sm"
          :disabled="inChatMatches.length === 0"
          aria-label="Previous match"
          @click="stepInChatMatch(-1)"
        >
          <ChatIcon name="chevron-up" :size="16" />
        </button>
        <button
          type="button"
          class="icon-btn-sm"
          :disabled="inChatMatches.length === 0"
          aria-label="Next match"
          @click="stepInChatMatch(1)"
        >
          <ChatIcon name="chevron-down" :size="16" />
        </button>
        <button
          type="button"
          class="icon-btn-sm"
          :aria-label="t('common.close')"
          @click="closeInChatSearch"
        >
          <ChatIcon name="x" :size="16" />
        </button>
      </div>

      <Transition name="ws-slide">
        <div v-if="wsState !== 'connected'" class="ws-banner">
          {{ wsState === 'connecting' ? t('chat.wsConnecting') : t('chat.wsDisconnected') }}
        </div>
      </Transition>

      <el-alert
        v-if="blocked"
        :title="t('chat.blockedBanner')"
        type="error"
        :closable="false"
        show-icon
        class="blocked-banner"
      />

      <!-- 消息滚动区 -->
      <div ref="messageListRef" class="message-list" @click="closeMsgContextMenu">
        <div v-if="messages.length === 0" class="empty-messages">
          {{ t('chat.startConversation', { name: conversation.peerNickname || conversation.peerUsername }) }}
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
            {{ msg.direction === 'out' ? t('chat.revokedSelf') : t('chat.revokedPeer') }}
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
                v-if="msg.contentType === 'image' || msg.contentType === 'file' || msg.contentType === 'audio'"
                :message="msg"
                @open-lightbox="handleOpenLightbox"
              />
              <div v-else class="msg-text">{{ msg.plaintextPayload.text }}</div>

              <div class="msg-meta">
                <span
                  v-if="msg.burnTtlSeconds > 0"
                  class="burn-pill"
                  :class="{ armed: msg.burnAt !== null }"
                  :title="msg.burnAt !== null ? t('burn.armedTip') : t('burn.waitingReadTip')"
                >
                  <ChatIcon name="flame" :size="11" :stroke-width="2" />
                  <span>{{ formatBurnRemaining(msg.burnAt, msg.burnTtlSeconds, burnNowTick) }}</span>
                </span>
                <span v-if="msg.editedAt" class="edited-tag">{{ t('chat.editedTag') }}</span>
                <span class="msg-time">{{ formatMsgTime(msg.createdAt) }}</span>
                <span v-if="msg.direction === 'out'" class="msg-status" :class="`st-${msg.status}`">
                  <button
                    v-if="msg.status === 'failed'"
                    type="button"
                    class="retry-btn"
                    @click.stop="handleRetry(msg)"
                  >
                    {{ t('chat.statusFailedRetry') }}
                  </button>
                  <ChatIcon
                    v-else-if="msg.status === 'sending'"
                    name="clock"
                    :size="13"
                    :stroke-width="1.9"
                  />
                  <ChatIcon
                    v-else-if="msg.status === 'sent'"
                    name="check"
                    :size="14"
                    :stroke-width="2"
                  />
                  <ChatIcon
                    v-else-if="msg.status === 'delivered' || msg.status === 'read'"
                    name="check-double"
                    :size="14"
                    :stroke-width="2"
                  />
                </span>
              </div>
            </div>

            <div class="hover-actions">
              <button type="button" class="action-chip" @click="startReply(msg)">
                {{ t('chat.reply') }}
              </button>
              <button
                v-if="canEditMessage(msg)"
                type="button"
                class="action-chip"
                @click="startEdit(msg)"
              >
                {{ t('chat.edit') }}
              </button>
              <button
                v-if="msg.contentType === 'text'"
                type="button"
                class="action-chip"
                @click="copyMessage(msg)"
              >
                {{ t('chat.copy') }}
              </button>
              <button
                v-if="msg.contentType === 'text'"
                type="button"
                class="action-chip"
                @click="openForward(msg)"
              >
                {{ t('chat.forward') }}
              </button>
              <button
                v-if="msg.direction === 'out'"
                type="button"
                class="action-chip danger"
                @click="handleRevoke(msg)"
              >
                {{ t('chat.revoke') }}
              </button>
              <button
                type="button"
                class="action-chip"
                @click="handleLocalDelete(msg)"
              >
                {{ t('chat.deleteLocal') }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 编辑提示条 -->
      <div v-if="editingTarget" class="reply-bar edit-bar">
        <div class="reply-bar-info">
          <ChatIcon name="edit-2" :size="13" class="edit-bar-icon" />
          <span class="reply-bar-label">{{ t('chat.editingLabel') }}</span>
          <span class="reply-bar-text">{{ editingTarget.plaintextPayload.text }}</span>
        </div>
        <button type="button" class="icon-btn-sm" :aria-label="t('common.cancel')" @click="cancelEdit">
          <ChatIcon name="x" :size="16" />
        </button>
      </div>

      <!-- 回复预览条 -->
      <div v-else-if="replyTarget" class="reply-bar">
        <div class="reply-bar-info">
          <span class="reply-bar-label">
            {{
              t('chat.replyingTo', {
                name: replyTarget.direction === 'out' ? t('chat.selfLabel') : conversation.peerNickname
              })
            }}
          </span>
          <span class="reply-bar-text">{{ replyTarget.plaintextPayload.text }}</span>
        </div>
        <button type="button" class="icon-btn-sm" :aria-label="t('common.close')" @click="replyTarget = null">
          <ChatIcon name="x" :size="16" />
        </button>
      </div>

      <!-- 待发送加密附件预览条 -->
      <div v-if="pendingFile" class="attachment-bar">
        <div class="attachment-info">
          <span class="attachment-name">
            <ChatIcon name="paperclip" :size="14" />
            <span>{{ pendingFile.name }} ({{ formatFileSize(pendingFile.size) }})</span>
          </span>
          <div v-if="isPendingImage" class="attachment-options">
            <el-checkbox v-model="pendingViewOnce" size="small">{{ t('chat.viewOnceCheckbox') }}</el-checkbox>
            <el-checkbox v-model="pendingCompress" size="small">{{ t('chat.compressCheckbox') }}</el-checkbox>
          </div>
          <el-progress v-if="uploadingMedia" :percentage="uploadProgress" :stroke-width="5" />
        </div>
        <div class="attachment-actions">
          <el-button size="small" :disabled="uploadingMedia" @click="clearPendingFile">
            {{ t('common.cancel') }}
          </el-button>
          <el-button size="small" type="primary" :loading="uploadingMedia" @click="handleSendMedia">
            {{ t('chat.encryptAndSend') }}
          </el-button>
        </div>
      </div>

      <!-- 加密语音录制条 / 胶囊式一体输入区 -->
      <footer class="composer">
        <input
          ref="fileInputRef"
          type="file"
          class="hidden-file-input"
          @change="handleFileInputChange"
        >

        <template v-if="isRecording">
          <div class="voice-recording-bar">
            <div class="voice-rec-status">
              <span class="rec-dot" />
              <span class="rec-label">{{ t('chat.voiceRecording') }}</span>
              <span class="rec-timer">{{ formatVoiceTimer(voiceDurationSec) }}</span>
            </div>
            <div class="voice-rec-actions">
              <el-button size="small" :disabled="uploadingVoice" @click="handleCancelVoice">
                {{ t('chat.voiceCancel') }}
              </el-button>
              <el-button size="small" type="primary" :loading="uploadingVoice" @click="handleFinishVoice">
                {{ t('chat.voiceSend') }}
              </el-button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="composer-capsule">
            <button
              type="button"
              class="capsule-icon-btn"
              :aria-label="t('chat.attachFile')"
              :title="t('chat.attachFile')"
              @click="triggerFilePicker"
            >
              <ChatIcon name="paperclip" :size="20" />
            </button>

            <div class="composer-input-wrap">
              <textarea
                ref="textareaRef"
                v-model="draftText"
                class="composer-textarea"
                rows="1"
                :maxlength="MAX_TEXT_LEN"
                :placeholder="t('chat.composerPlaceholder')"
                @input="handleDraftInput"
                @keydown="handleKeydown"
                @paste="handlePaste"
                @focus="handleComposerFocus"
              />
              <span v-if="draftText.length > 3500" class="char-counter">
                {{ draftText.length }} / {{ MAX_TEXT_LEN }}
              </span>
            </div>

            <el-popover placement="top-end" :width="280" trigger="click">
              <template #reference>
                <button
                  type="button"
                  class="capsule-icon-btn"
                  :aria-label="t('chat.emoji')"
                  :title="t('chat.emoji')"
                >
                  <ChatIcon name="smile" :size="20" />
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

            <!-- 底部火焰与顶栏一致：带秒数角标并弹出 8 档菜单，防止误触关闭 -->
            <el-dropdown trigger="click" placement="top-end" @command="handleBurnSelect">
              <button
                type="button"
                class="capsule-icon-btn capsule-burn-btn"
                :class="{ active: conversation.burnTtlSeconds > 0 }"
                data-testid="quick-burn-btn"
                :aria-label="t('chat.burnBtn')"
                :title="
                  conversation.burnTtlSeconds > 0
                    ? `${t('chat.burnBtn')}: ${burnShortLabel(conversation.burnTtlSeconds)}`
                    : t('chat.burnBtn')
                "
              >
                <ChatIcon name="flame" :size="20" />
                <span v-if="conversation.burnTtlSeconds > 0" class="capsule-burn-badge">
                  {{ formatBurnCompact(conversation.burnTtlSeconds) }}
                </span>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item
                    v-for="opt in BURN_DURATION_OPTIONS"
                    :key="opt.seconds"
                    :command="opt.seconds"
                    :class="{ 'is-active-burn': conversation.burnTtlSeconds === opt.seconds }"
                  >
                    <span class="burn-menu-row">
                      <span>{{ burnOptionLabel(opt.seconds) }}</span>
                      <span v-if="opt.seconds === DEFAULT_QUICK_BURN_SECONDS" class="burn-default-tag">
                        {{ t('burn.defaultTag') }}
                      </span>
                    </span>
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>

            <button
              v-if="!editingTarget"
              type="button"
              class="capsule-icon-btn"
              data-testid="voice-record-btn"
              :disabled="uploadingVoice"
              :aria-label="t('chat.voiceStart')"
              :title="t('chat.voiceStart')"
              @click="handleStartVoice"
            >
              <ChatIcon name="mic" :size="20" />
            </button>
          </div>

          <button
            type="button"
            class="send-circle-btn"
            :disabled="!canSend"
            :aria-label="editingTarget ? t('chat.editSaveBtn') : t('chat.sendBtn')"
            :title="editingTarget ? t('chat.editSaveBtn') : t('chat.sendBtn')"
            @click="handleSend"
          >
            <ChatIcon :name="editingTarget ? 'check' : 'send'" :size="18" />
          </button>
        </template>
      </footer>

      <!-- 消息右键菜单 -->
      <div
        v-if="msgMenu.visible && msgMenu.msg"
        class="context-menu"
        :style="{ left: `${msgMenu.x}px`, top: `${msgMenu.y}px` }"
        @click.stop
      >
        <button type="button" class="ctx-item" @click="runMsgMenu('reply')">{{ t('chat.replyFull') }}</button>
        <button
          v-if="canEditMessage(msgMenu.msg)"
          type="button"
          class="ctx-item"
          @click="runMsgMenu('edit')"
        >
          {{ t('chat.editFull') }}
        </button>
        <button
          v-if="msgMenu.msg.contentType === 'text'"
          type="button"
          class="ctx-item"
          @click="runMsgMenu('copy')"
        >
          {{ t('chat.copyFull') }}
        </button>
        <button
          v-if="msgMenu.msg.contentType === 'text'"
          type="button"
          class="ctx-item"
          @click="runMsgMenu('forward')"
        >
          {{ t('chat.forwardFull') }}
        </button>
        <button
          v-if="msgMenu.msg.direction === 'out'"
          type="button"
          class="ctx-item danger"
          @click="runMsgMenu('revoke')"
        >
          {{ t('chat.revokeFull') }}
        </button>
        <button type="button" class="ctx-item" @click="runMsgMenu('delete')">{{ t('chat.deleteLocalFull') }}</button>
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
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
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
  DEFAULT_QUICK_BURN_SECONDS,
  formatBurnCompact,
  formatBurnDuration,
  formatBurnRemaining,
  useBurnNowTick
} from '@/composables/useBurnTimer';
import {
  formatVoiceTimer,
  useVoiceRecorder,
  type VoiceRecordingResult
} from '@/composables/useVoiceRecorder';
import { extractApiErrorMessage } from '@/api/http';
import type { ContactItem, LocalConversation } from '@/types/contact';
import type { LocalMessage, PeerPresence, WSConnectionState } from '@/types/message';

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

const { t } = useI18n();
const store = useStore();
const burnNowTick = useBurnNowTick();

function burnOptionLabel(seconds: number): string {
  switch (seconds) {
    case 0:
      return t('burn.off');
    case 3:
      return t('burn.s3');
    case 5:
      return t('burn.s5');
    case 10:
      return t('burn.s10');
    case 30:
      return t('burn.s30');
    case 60:
      return t('burn.m1');
    case 3600:
      return t('burn.h1');
    case 86400:
      return t('burn.h24');
    default:
      return formatBurnDuration(seconds);
  }
}

function burnShortLabel(seconds: number): string {
  switch (seconds) {
    case 0:
      return t('burn.offShort');
    case 3:
      return t('burn.s3Short');
    case 5:
      return t('burn.s5Short');
    case 10:
      return t('burn.s10Short');
    case 30:
      return t('burn.s30Short');
    case 60:
      return t('burn.m1Short');
    case 3600:
      return t('burn.h1Short');
    case 86400:
      return t('burn.h24Short');
    default:
      return formatBurnDuration(seconds);
  }
}

const draftText = ref('');
const replyTarget = ref<LocalMessage | null>(null);
const editingTarget = ref<LocalMessage | null>(null);
const forwardTarget = ref<LocalMessage | null>(null);
const forwardDialogVisible = ref(false);
const safetyDrawerVisible = ref(false);
const highlightedMsgId = ref<string | null>(null);

// In-chat zero-knowledge search state
const inChatSearchOpen = ref(false);
const inChatSearchQuery = ref('');
const inChatMatches = ref<LocalMessage[]>([]);
const inChatMatchIndex = ref(0);
const inChatSearchInputRef = ref<HTMLInputElement | null>(null);
let inChatSearchTimer: ReturnType<typeof setTimeout> | null = null;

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
const uploadingVoice = ref(false);

const {
  isRecording,
  durationSec: voiceDurationSec,
  startRecording,
  stopRecording,
  cancelRecording
} = useVoiceRecorder((result, reason) => {
  if (reason === 'too_short') {
    ElMessage.warning(t('chat.voiceTooShort'));
    return;
  }
  if (result) {
    ElMessage.info(t('chat.voiceMaxReached'));
    void sendRecordedVoice(result);
  }
});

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
const pendingJumpMsgId = computed(() => store.state.jumpToMessageId as string | null);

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

const isPeerOnline = computed(() => {
  const presence = peerPresence.value;
  return Boolean(presence && !presence.hidden && presence.online);
});

const statusSubtitle = computed(() => {
  if (!props.conversation) return '';
  if (isPeerTyping.value) return t('chat.typing');
  const presence = peerPresence.value;
  if (!presence || presence.hidden) {
    return `@${props.conversation.peerUsername}`;
  }
  if (presence.online) return t('chat.online');
  if (presence.last_seen > 0) {
    return t('chat.lastSeen', { time: formatMsgTime(presence.last_seen) });
  }
  return `@${props.conversation.peerUsername}`;
});

const canSend = computed(() => {
  const trimmed = draftText.value.trim();
  return Boolean(props.conversation && trimmed.length > 0 && trimmed.length <= MAX_TEXT_LEN);
});

function canEditMessage(msg: LocalMessage): boolean {
  return msg.direction === 'out' && msg.contentType === 'text' && msg.status !== 'revoked';
}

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

function findMessageById(id: string): LocalMessage | undefined {
  return messages.value.find((m) => m.id === id);
}

function getQuotedAuthor(replyId: string): string {
  const target = findMessageById(replyId);
  if (!target) return t('chat.origMsgFallback');
  if (target.direction === 'out') return t('chat.meLabel');
  return props.conversation?.peerNickname || props.conversation?.peerUsername || t('chat.peerLabel');
}

function getQuotedSnippet(replyId: string): string {
  const target = findMessageById(replyId);
  if (!target) return t('chat.origMsgDeleted');
  if (target.status === 'revoked') return t('chat.origMsgRevoked');
  return target.plaintextPayload.text.slice(0, 60);
}

function jumpToMessage(targetId: string, silentIfMissing = false): void {
  const el = messageEls.get(targetId);
  if (!el) {
    if (!silentIfMissing) {
      ElMessage.info(t('chat.origMsgNotFound'));
    }
    return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  highlightedMsgId.value = targetId;
  if (highlightTimer) clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => {
    highlightedMsgId.value = null;
  }, 1800);
}

function scrollToBottom(): void {
  void nextTick(() => {
    const el = messageListRef.value;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  });
}

function autoResizeTextarea(): void {
  const el = textareaRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
}

function handleComposerFocus(): void {
  if (window.innerWidth <= 767) {
    setTimeout(() => scrollToBottom(), 180);
  }
}

function handleDraftInput(): void {
  autoResizeTextarea();
  if (!props.conversation || editingTarget.value) return;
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
  if (event.key === 'Escape' && editingTarget.value) {
    event.preventDefault();
    cancelEdit();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void handleSend();
  }
}

function appendEmoji(emoji: string): void {
  draftText.value += emoji;
  void nextTick(() => {
    autoResizeTextarea();
    textareaRef.value?.focus();
  });
}

function stageAttachmentFile(file: File): void {
  if (file.size <= 0) {
    ElMessage.warning(t('chat.emptyFileWarn'));
    return;
  }
  if (file.size > MAX_MEDIA_FILE_BYTES - 64) {
    ElMessage.warning(t('chat.fileTooLargeWarn'));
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
    ElMessage.error(extractApiErrorMessage(err, t('chat.uploadFailed')));
  } finally {
    uploadingMedia.value = false;
  }
}

async function handleStartVoice(): Promise<void> {
  if (!props.conversation || uploadingVoice.value) return;
  const errCode = await startRecording();
  if (errCode === 'unsupported') {
    ElMessage.warning(t('chat.voiceUnsupported'));
  } else if (errCode === 'permission_denied') {
    ElMessage.warning(t('chat.voicePermissionDenied'));
  } else if (errCode === 'failed') {
    ElMessage.error(t('common.operationFailed'));
  }
}

function handleCancelVoice(): void {
  cancelRecording();
}

async function sendRecordedVoice(result: VoiceRecordingResult): Promise<void> {
  if (!props.conversation || uploadingVoice.value) return;
  uploadingVoice.value = true;
  try {
    await store.dispatch('sendVoiceMessage', {
      peerId: props.conversation.peerId,
      blob: result.blob,
      mime: result.mime,
      durationSec: result.durationSec,
      replyToId: replyTarget.value?.id ?? null
    });
    replyTarget.value = null;
    scrollToBottom();
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('chat.uploadFailed')));
  } finally {
    uploadingVoice.value = false;
  }
}

async function handleFinishVoice(): Promise<void> {
  const result = await stopRecording();
  if (!result) {
    ElMessage.warning(t('chat.voiceTooShort'));
    return;
  }
  await sendRecordedVoice(result);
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

function startEdit(msg: LocalMessage): void {
  if (!canEditMessage(msg)) return;
  replyTarget.value = null;
  editingTarget.value = msg;
  draftText.value = msg.plaintextPayload.text;
  void nextTick(() => {
    autoResizeTextarea();
    textareaRef.value?.focus();
  });
}

function cancelEdit(): void {
  editingTarget.value = null;
  draftText.value = '';
  void nextTick(() => autoResizeTextarea());
}

async function handleSend(): Promise<void> {
  if (!props.conversation) return;
  const trimmed = draftText.value.trim();

  if (editingTarget.value) {
    if (!trimmed) {
      ElMessage.warning(t('chat.editEmptyWarn'));
      return;
    }
    const target = editingTarget.value;
    editingTarget.value = null;
    draftText.value = '';
    void nextTick(() => autoResizeTextarea());

    const updated = await store.dispatch('editTextMessage', {
      message: target,
      newText: trimmed
    });
    if (updated) {
      ElMessage.success(t('chat.editSuccess'));
    }
    return;
  }

  if (!canSend.value) return;
  const text = draftText.value;
  const replyToId = replyTarget.value?.id ?? null;

  draftText.value = '';
  replyTarget.value = null;
  void nextTick(() => autoResizeTextarea());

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
  editingTarget.value = null;
  replyTarget.value = msg;
  textareaRef.value?.focus();
}

async function copyMessage(msg: LocalMessage): Promise<void> {
  try {
    await navigator.clipboard.writeText(msg.plaintextPayload.text);
    ElMessage.success(t('common.copied'));
  } catch {
    ElMessage.warning(t('common.clipboardDenied'));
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
  ElMessage.success(t('chat.forwardedTo', { name: contact.nickname }));
}

async function handleRevoke(msg: LocalMessage): Promise<void> {
  try {
    await ElMessageBox.confirm(
      t('chat.revokeConfirmBody'),
      t('chat.revokeConfirmTitle'),
      { confirmButtonText: t('chat.revoke'), cancelButtonText: t('common.cancel'), type: 'warning' }
    );
    await store.dispatch('revokeMessage', msg);
    ElMessage.success(t('chat.revokeSuccess'));
  } catch {
    // user cancelled
  }
}

async function handleLocalDelete(msg: LocalMessage): Promise<void> {
  await store.dispatch('deleteLocalMessage', msg);
  ElMessage.success(t('chat.deleteMsgSuccess'));
}

function openMsgContextMenu(event: MouseEvent, msg: LocalMessage): void {
  msgMenu.visible = true;
  msgMenu.x = Math.min(event.clientX, window.innerWidth - 150);
  msgMenu.y = Math.min(event.clientY, window.innerHeight - 210);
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
  else if (action === 'edit') startEdit(msg);
  else if (action === 'copy') await copyMessage(msg);
  else if (action === 'forward') openForward(msg);
  else if (action === 'revoke') await handleRevoke(msg);
  else if (action === 'delete') await handleLocalDelete(msg);
}

function openInChatSearch(): void {
  if (!props.conversation) return;
  inChatSearchOpen.value = true;
  void nextTick(() => inChatSearchInputRef.value?.focus());
}

function closeInChatSearch(): void {
  inChatSearchOpen.value = false;
  inChatSearchQuery.value = '';
  inChatMatches.value = [];
  inChatMatchIndex.value = 0;
}

function stepInChatMatch(delta: number): void {
  const total = inChatMatches.value.length;
  if (total === 0) return;
  inChatMatchIndex.value = (inChatMatchIndex.value + delta + total) % total;
  jumpToMessage(inChatMatches.value[inChatMatchIndex.value].id, true);
}

async function handleBurnSelect(seconds: number): Promise<void> {
  if (!props.conversation || props.conversation.burnTtlSeconds === seconds) return;
  await store.dispatch('setConversationBurnTtl', {
    peerId: props.conversation.peerId,
    burnTtlSeconds: seconds
  });
}

async function handleMoreCommand(command: string): Promise<void> {
  if (command === 'search') {
    openInChatSearch();
  } else if (command === 'pin') {
    await handleTogglePin();
  } else if (command === 'mute') {
    await handleToggleMute();
  } else if (command === 'safety') {
    safetyDrawerVisible.value = true;
  } else if (command === 'block') {
    await handleToggleBlock();
  }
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
    ElMessage.success(next ? t('sidebar.blockedSuccess') : t('sidebar.unblockedSuccess'));
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('common.operationFailed')));
  }
}

function handleGlobalShortcut(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    if (!props.conversation) return;
    event.preventDefault();
    if (inChatSearchOpen.value) {
      closeInChatSearch();
    } else {
      openInChatSearch();
    }
  }
}

watch(inChatSearchQuery, (val) => {
  if (inChatSearchTimer) {
    clearTimeout(inChatSearchTimer);
    inChatSearchTimer = null;
  }
  const trimmed = val.trim();
  if (!trimmed || !props.conversation) {
    inChatMatches.value = [];
    inChatMatchIndex.value = 0;
    return;
  }
  const peerId = props.conversation.peerId;
  inChatSearchTimer = setTimeout(() => {
    void (async () => {
      const results = (await store.dispatch('searchLocalMessages', {
        query: trimmed,
        peerId,
        limit: 50
      })) as LocalMessage[];
      if (inChatSearchQuery.value.trim() === trimmed) {
        inChatMatches.value = results;
        inChatMatchIndex.value = 0;
        if (results.length > 0) {
          jumpToMessage(results[0].id, true);
        }
      }
    })();
  }, 180);
});

watch(
  () => props.conversation?.peerId,
  () => {
    replyTarget.value = null;
    editingTarget.value = null;
    closeInChatSearch();
    closeMsgContextMenu();
    if (isRecording.value) {
      cancelRecording();
    }
    if (!pendingJumpMsgId.value) {
      scrollToBottom();
    }
  }
);

watch(
  () => messages.value.length,
  () => {
    if (pendingJumpMsgId.value) {
      const targetId = pendingJumpMsgId.value;
      void nextTick(() => {
        if (messageEls.has(targetId)) {
          jumpToMessage(targetId, true);
          store.commit('SET_JUMP_TO_MESSAGE_ID', null);
        }
      });
      return;
    }
    scrollToBottom();
  }
);

watch(
  pendingJumpMsgId,
  (targetId) => {
    if (!targetId) return;
    void nextTick(() => {
      if (messageEls.has(targetId)) {
        jumpToMessage(targetId, true);
        store.commit('SET_JUMP_TO_MESSAGE_ID', null);
      }
    });
  },
  { immediate: true }
);

onMounted(() => {
  window.addEventListener('click', closeMsgContextMenu);
  window.addEventListener('keydown', handleGlobalShortcut);
});

onBeforeUnmount(() => {
  window.removeEventListener('click', closeMsgContextMenu);
  window.removeEventListener('keydown', handleGlobalShortcut);
  if (typingStopTimer) clearTimeout(typingStopTimer);
  if (highlightTimer) clearTimeout(highlightTimer);
  if (inChatSearchTimer) clearTimeout(inChatSearchTimer);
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
  max-width: 360px;
  text-align: center;
  color: @text-secondary;

  .empty-icon {
    width: 56px;
    height: 56px;
    margin: 0 auto 14px;
    border-radius: 50%;
    background-color: @bg-surface;
    color: @accent-color;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: @bubble-shadow;
  }

  h2 {
    margin: 0 0 8px;
    font-size: 19px;
    font-weight: 600;
    color: @text-primary;
  }

  p {
    margin: 0;
    font-size: 13px;
    line-height: 1.65;
  }
}

.chat-header {
  height: 60px;
  padding: 0 18px;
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
  gap: 12px;
  min-width: 0;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 36px;
  height: 36px;
  padding: 0 8px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: @text-secondary;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }
}

.icon-btn-sm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: @text-muted;
  cursor: pointer;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.mobile-back-btn {
  display: none;
  padding: 0;
  width: 36px;
}

.peer-avatar {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background-color: @accent-color;
  color: #ffffff;
  font-size: 15px;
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
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.peer-status {
  margin-top: 2px;
  font-size: 12px;
  color: @text-muted;
  line-height: 1.2;

  &.online,
  &.typing {
    color: @accent-color;
    font-weight: 500;
  }
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.burn-trigger-btn.active {
  color: @burn-color;
  background-color: @burn-bg;
  padding: 0 10px;

  &:hover {
    color: @burn-color;
    background-color: @burn-bg;
  }
}

.burn-badge {
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}

.burn-menu-row {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 124px;
}

.burn-default-tag {
  font-size: 11px;
  color: @burn-color;
  background-color: @burn-bg;
  padding: 1px 6px;
  border-radius: 999px;
}

.dropdown-item-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;

  &.is-danger {
    color: @danger-color;
  }
}

.inchat-search-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 16px;
  background-color: @bg-surface;
  border-bottom: 1px solid @border-color;
  flex-shrink: 0;
}

.inchat-search-icon {
  color: @text-muted;
}

.inchat-search-input {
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

.inchat-search-count {
  font-size: 12px;
  color: @text-muted;
  white-space: nowrap;
}

.ws-slide-enter-active,
.ws-slide-leave-active {
  transition: max-height 0.22s ease, opacity 0.22s ease, padding 0.22s ease;
  overflow: hidden;
  max-height: 40px;
}

.ws-slide-enter-from,
.ws-slide-leave-to {
  max-height: 0;
  opacity: 0;
  padding-top: 0;
  padding-bottom: 0;
}

.ws-banner {
  background-color: rgba(245, 158, 11, 0.14);
  color: #b45309;
  font-size: 12px;
  text-align: center;
  padding: 6px 12px;
  border-bottom: 1px solid rgba(245, 158, 11, 0.25);
}

.blocked-banner {
  border-radius: 0;
}

.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 18px 24px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.empty-messages {
  margin: auto;
  padding: 8px 16px;
  border-radius: 999px;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  font-size: 13px;
  color: @text-muted;
}

.msg-row {
  display: flex;
  flex-direction: column;
  transition: background-color 0.25s ease;
  border-radius: @radius-sm;
  padding: 1px 4px;

  &.is-out {
    align-items: flex-end;
  }

  &.is-in {
    align-items: flex-start;
  }

  &.is-highlighted {
    background-color: rgba(250, 204, 21, 0.26);
  }
}

.system-warning-pill {
  align-self: center;
  max-width: 82%;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  padding: 5px 14px;
  border-radius: 999px;
  text-align: center;
  margin: 4px 0;
}

.revoked-pill {
  align-self: center;
  font-size: 12px;
  color: @text-muted;
  background-color: @bg-subtle;
  padding: 4px 12px;
  border-radius: 999px;
  margin: 2px 0;
}

.bubble-wrap {
  max-width: min(70%, 540px);
  display: flex;
  flex-direction: column;
  gap: 3px;

  &:hover .hover-actions {
    opacity: 1;
    pointer-events: auto;
  }
}

.is-out .bubble-wrap {
  align-items: flex-end;
}

.msg-bubble {
  padding: 8px 12px 7px;
  border-radius: 16px;
  border-bottom-left-radius: 4px;
  background-color: @bubble-in-bg;
  box-shadow: @bubble-shadow;
  color: @text-primary;
  word-break: break-word;
  min-width: 72px;
}

.is-out .msg-bubble {
  background-color: @bubble-out-bg;
  border-bottom-left-radius: 16px;
  border-bottom-right-radius: 4px;
}

.reply-quote {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  border: none;
  border-left: 2.5px solid @accent-color;
  background-color: rgba(43, 130, 230, 0.08);
  border-radius: 6px;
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
  font-size: 14.5px;
  line-height: 1.5;
  white-space: pre-wrap;
}

.msg-meta {
  margin-top: 3px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  font-size: 11px;
  line-height: 1;
  color: @text-muted;
}

.edited-tag {
  font-size: 10.5px;
  color: @text-muted;
  font-style: italic;
}

.burn-pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 10.5px;
  color: @burn-color;
  background-color: @burn-bg;
  padding: 2px 6px;
  border-radius: 999px;

  &.armed {
    color: @danger-color;
    background-color: rgba(220, 38, 38, 0.14);
    font-weight: 600;
  }
}

.msg-status {
  display: inline-flex;
  align-items: center;
  color: @text-muted;

  &.st-read {
    color: @accent-color;
  }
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
  border: none;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  color: @text-secondary;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 999px;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &.danger:hover {
    color: @danger-color;
  }
}

.reply-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 18px;
  background-color: @bg-surface;
  border-top: 1px solid @border-color;
  border-left: 3px solid @accent-color;
}

.edit-bar-icon {
  color: @accent-color;
  margin-right: 4px;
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

.drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 50;
  background-color: rgba(43, 130, 230, 0.12);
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
  padding: 10px 18px;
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
  display: inline-flex;
  align-items: center;
  gap: 6px;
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
  padding: 10px 18px calc(14px + env(safe-area-inset-bottom));
  background-color: @bg-surface;
  border-top: 1px solid @border-color;
  flex-shrink: 0;
}

.voice-recording-bar {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-radius: 24px;
  background-color: @composer-bg;
}

.voice-rec-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: @text-primary;
}

.rec-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background-color: @danger-color;
  animation: rec-pulse 1.1s infinite ease-in-out;
}

@keyframes rec-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.82);
  }
}

.rec-timer {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: @danger-color;
}

.voice-rec-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.composer-capsule {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-end;
  gap: 4px;
  padding: 5px 8px;
  border-radius: 24px;
  background-color: @composer-bg;
  border: 1px solid transparent;
  transition: border-color 0.15s ease, background-color 0.15s ease;

  &:focus-within {
    border-color: @accent-color;
    background-color: @bg-surface;
  }
}

.capsule-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 34px;
  height: 34px;
  padding: 0 7px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: @text-secondary;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.14s ease, color 0.14s ease;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &.capsule-burn-btn.active {
    color: @burn-color;
    background-color: @burn-bg;
  }
}

.capsule-burn-badge {
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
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
  min-width: 0;
  position: relative;
  display: flex;
  align-items: center;
}

.composer-textarea {
  width: 100%;
  resize: none;
  border: none;
  background: transparent;
  padding: 7px 6px;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.45;
  max-height: 132px;
  overflow-y: auto;
  color: @text-primary;
  outline: none;

  &::placeholder {
    color: @text-muted;
  }
}

.char-counter {
  position: absolute;
  right: 6px;
  bottom: 2px;
  font-size: 10.5px;
  color: @text-muted;
}

.send-circle-btn {
  width: 42px;
  height: 42px;
  border: none;
  border-radius: 50%;
  background-color: @accent-color;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.15s ease, transform 0.1s ease, opacity 0.15s ease;

  &:hover:not(:disabled) {
    background-color: @accent-hover;
  }

  &:active:not(:disabled) {
    transform: scale(0.95);
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 148px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-md;
  padding: 5px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  display: flex;
  flex-direction: column;
}

.ctx-item {
  border: none;
  background: transparent;
  text-align: left;
  padding: 8px 12px;
  font-size: 13px;
  color: @text-primary;
  border-radius: @radius-sm;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
  }

  &.danger {
    color: @danger-color;
  }
}

@media (max-width: 767px) {
  .mobile-back-btn {
    display: inline-flex;
  }

  .chat-header {
    padding: 0 10px;
  }

  .message-list {
    padding: 12px 12px 8px;
  }

  .composer {
    padding: 8px 10px calc(10px + env(safe-area-inset-bottom));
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
