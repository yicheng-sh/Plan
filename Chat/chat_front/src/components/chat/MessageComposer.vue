<template>
  <Transition name="composer-mode" mode="out-in">
    <!-- 多选模式底部胶囊批量操作栏 -->
    <footer v-if="selectionMode" key="batch-mode" class="composer batch-bar" data-testid="batch-action-bar">
      <div class="batch-capsule">
        <div class="batch-info">
          {{ t('chat.selectedCount', { count: selectedCount }) }}
        </div>
        <div class="batch-actions">
          <button
            type="button"
            class="batch-pill-btn primary"
            :disabled="selectedCount === 0 || batchBusy"
            @click="$emit('batch-forward')"
          >
            <ChatIcon name="forward" :size="15" />
            <span>{{ t('chat.batchForward') }}</span>
          </button>
          <button
            type="button"
            class="batch-pill-btn danger"
            :disabled="selectedCount === 0 || batchBusy"
            @click="$emit('batch-delete')"
          >
            <ChatIcon name="trash" :size="15" />
            <span>{{ t('chat.batchDelete') }}</span>
          </button>
          <button
            type="button"
            class="batch-pill-btn ghost"
            :disabled="batchBusy"
            @click="$emit('exit-select')"
          >
            <ChatIcon name="x" :size="15" />
            <span>{{ t('chat.exitSelect') }}</span>
          </button>
        </div>
      </div>
    </footer>

    <div v-else key="compose-mode" class="composer-stack">
      <!-- 编辑提示条 / 回复预览条平滑展开（居中对齐 820px 阅读列） -->
      <Transition name="composer-panel" mode="out-in">
        <div v-if="editingTarget" key="edit-bar" class="composer-dock-row">
          <div class="reply-bar edit-bar">
            <div class="reply-bar-info">
              <ChatIcon name="edit-2" :size="13" class="edit-bar-icon" />
              <span class="reply-bar-label">{{ t('chat.editingLabel') }}</span>
              <span class="reply-bar-text">{{ editingTarget.plaintextPayload.text }}</span>
            </div>
            <button type="button" class="icon-btn-sm" :aria-label="t('common.cancel')" @click="$emit('cancel-edit')">
              <ChatIcon name="x" :size="16" />
            </button>
          </div>
        </div>

        <div v-else-if="replyTarget" key="reply-bar" class="composer-dock-row">
          <div class="reply-bar">
            <div class="reply-bar-info">
              <span class="reply-bar-label">
                {{
                  t('chat.replyingTo', {
                    name:
                      replyTarget.direction === 'out'
                        ? t('chat.selfLabel')
                        : conversation.remark || conversation.peerNickname || conversation.peerUsername
                  })
                }}
              </span>
              <span class="reply-bar-text">{{ replyTargetSummary }}</span>
            </div>
            <button type="button" class="icon-btn-sm" :aria-label="t('common.close')" @click="$emit('cancel-reply')">
              <ChatIcon name="x" :size="16" />
            </button>
          </div>
        </div>
      </Transition>

      <!-- 待发送加密附件预览条（居中对齐 820px 阅读列） -->
      <Transition name="composer-panel">
        <div v-if="pendingFile" class="composer-dock-row">
          <div class="attachment-bar" data-testid="pending-attachment-bar">
            <img
              v-if="isPendingImage && pendingThumbUrl"
              :src="pendingThumbUrl"
              :alt="pendingFile.name"
              class="attachment-thumb"
              data-testid="pending-image-thumb"
            >
            <div
              v-else-if="isPendingVideo"
              class="attachment-video-badge"
              data-testid="pending-video-thumb"
              aria-hidden="true"
            >
              <ChatIcon name="play" :size="18" />
            </div>
            <div class="attachment-info">
              <span class="attachment-name">
                <ChatIcon :name="isPendingImage ? 'image' : isPendingVideo ? 'video' : 'paperclip'" :size="14" />
                <span>{{ pendingFile.name }} ({{ formatFileSize(pendingFile.size) }})</span>
              </span>
              <div v-if="isPendingImage" class="attachment-options">
                <el-checkbox
                  :model-value="!pendingCompress"
                  size="small"
                  data-testid="send-original-checkbox"
                  @update:model-value="$emit('update:pendingCompress', !Boolean($event))"
                >
                  {{ t('chat.sendOriginalCheckbox', { size: formatFileSize(pendingFile.size) }) }}
                </el-checkbox>
                <el-checkbox
                  :model-value="pendingViewOnce"
                  size="small"
                  @update:model-value="$emit('update:pendingViewOnce', Boolean($event))"
                >
                  {{ t('chat.viewOnceCheckbox') }}
                </el-checkbox>
                <span class="compress-mode-chip" :class="{ original: !pendingCompress }">
                  {{ pendingCompress ? t('chat.smartCompressHint') : t('chat.originalUploadHint') }}
                </span>
              </div>
              <input
                v-if="isPendingImage || isPendingVideo"
                ref="captionInputRef"
                :value="pendingCaption"
                type="text"
                maxlength="1000"
                class="attachment-caption-input"
                data-testid="pending-caption-input"
                :placeholder="t('media.captionPlaceholder')"
                :disabled="uploadingMedia"
                @input="$emit('update:pendingCaption', ($event.target as HTMLInputElement).value)"
                @keydown.enter="onCaptionEnter"
                @keydown.esc.stop.prevent="!uploadingMedia && $emit('clear-pending-file')"
              >
              <el-progress v-if="uploadingMedia" :percentage="uploadProgress" :stroke-width="5" />
            </div>
            <div class="attachment-actions">
              <el-button size="small" :disabled="uploadingMedia" @click="$emit('clear-pending-file')">
                {{ t('common.cancel') }}
              </el-button>
              <el-button size="small" type="primary" :loading="uploadingMedia" @click="$emit('send-media')">
                {{ t('chat.encryptAndSend') }}
              </el-button>
            </div>
          </div>
        </div>
      </Transition>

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
              <div class="voice-waveform" aria-hidden="true">
                <span v-for="barIdx in 7" :key="barIdx" class="wave-bar" :style="{ '--bar-idx': barIdx }" />
              </div>
              <span class="rec-timer">{{ formatVoiceTimer(voiceDurationSec) }}</span>
            </div>
            <div class="voice-rec-actions">
              <el-button size="small" :disabled="uploadingVoice" @click="$emit('cancel-voice')">
                {{ t('chat.voiceCancel') }}
              </el-button>
              <el-button size="small" type="primary" :loading="uploadingVoice" @click="$emit('finish-voice')">
                {{ t('chat.voiceSend') }}
              </el-button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="composer-inner-row">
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
                  :value="draftText"
                  class="composer-textarea"
                  rows="1"
                  :maxlength="MAX_TEXT_LEN"
                  :placeholder="effectivePlaceholder"
                  @input="onTextareaInput"
                  @click="updateSelectionSnapshot"
                  @keyup="updateSelectionSnapshot"
                  @select="updateSelectionSnapshot"
                  @blur="updateSelectionSnapshot"
                  @compositionstart="onCompositionStart"
                  @compositionend="onCompositionEnd"
                  @keydown="onTextareaKeydown"
                  @paste="onTextareaPaste"
                  @focus="$emit('focus')"
                />
                <span v-if="draftText.length > 3500" class="char-counter">
                  {{ draftText.length }} / {{ MAX_TEXT_LEN }}
                </span>
              </div>

              <el-popover
                placement="top-end"
                :width="338"
                trigger="click"
                popper-class="emoji-popover-card"
                @show="handleEmojiPopoverShow"
              >
                <template #reference>
                  <button
                    type="button"
                    class="capsule-icon-btn"
                    data-testid="emoji-trigger-btn"
                    :aria-label="t('chat.emoji')"
                    :title="t('chat.emoji')"
                  >
                    <ChatIcon name="smile" :size="20" />
                  </button>
                </template>
                <EmojiPickerPanel ref="emojiPickerRef" @select="appendEmoji" />
              </el-popover>

              <el-dropdown trigger="click" placement="top-end" @command="(s: number) => $emit('burn-select', s)">
                <button
                  type="button"
                  class="capsule-icon-btn capsule-burn-btn"
                  :class="{ active: conversation.burnTtlSeconds > 0 }"
                  data-testid="quick-burn-btn"
                  :aria-label="t('chat.burnBtn')"
                  :title="t('chat.burnBtn')"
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
                @click="$emit('start-voice')"
              >
                <ChatIcon name="mic" :size="20" />
              </button>
            </div>

            <button
              type="button"
              class="send-circle-btn"
              :class="{ 'is-ready': canSend, 'is-launching': sendLaunching }"
              :disabled="!canSend"
              :aria-label="editingTarget ? t('chat.editSaveBtn') : t('chat.sendBtn')"
              :title="editingTarget ? t('chat.editSaveBtn') : t('chat.sendBtn')"
              @click="triggerSend"
            >
              <Transition name="send-icon-pop" mode="out-in">
                <ChatIcon :key="editingTarget ? 'check' : 'send'" :name="editingTarget ? 'check' : 'send'" :size="18" />
              </Transition>
            </button>
          </div>
        </template>
      </footer>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import EmojiPickerPanel from '@/components/chat/EmojiPickerPanel.vue';
import { formatFileSize } from '@/crypto/mediaCrypto';
import {
  BURN_DURATION_OPTIONS,
  DEFAULT_QUICK_BURN_SECONDS,
  formatBurnCompact,
  formatBurnDuration
} from '@/composables/useBurnTimer';
import { formatVoiceTimer } from '@/composables/useVoiceRecorder';
import { formatMessageQuoteSummary } from '@/utils/quoteSummary';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';

const MAX_TEXT_LEN = 4000;

const props = defineProps<{
  conversation: LocalConversation;
  draftText: string;
  replyTarget: LocalMessage | null;
  editingTarget: LocalMessage | null;
  pendingFile: File | null;
  isPendingImage: boolean;
  isPendingVideo?: boolean;
  pendingCaption: string;
  pendingViewOnce: boolean;
  pendingCompress: boolean;
  uploadingMedia: boolean;
  uploadProgress: number;
  isRecording: boolean;
  voiceDurationSec: number;
  uploadingVoice: boolean;
  selectionMode: boolean;
  selectedCount: number;
  batchBusy: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:draftText', val: string): void;
  (e: 'update:pendingCaption', val: string): void;
  (e: 'update:pendingViewOnce', val: boolean): void;
  (e: 'update:pendingCompress', val: boolean): void;
  (e: 'draft-input'): void;
  (e: 'send'): void;
  (e: 'cancel-reply'): void;
  (e: 'cancel-edit'): void;
  (e: 'stage-file', file: File): void;
  (e: 'clear-pending-file'): void;
  (e: 'send-media'): void;
  (e: 'burn-select', seconds: number): void;
  (e: 'start-voice'): void;
  (e: 'cancel-voice'): void;
  (e: 'finish-voice'): void;
  (e: 'batch-forward'): void;
  (e: 'batch-delete'): void;
  (e: 'exit-select'): void;
  (e: 'edit-last-own'): void;
  (e: 'focus'): void;
}>();

const { t } = useI18n();
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const captionInputRef = ref<HTMLInputElement | null>(null);
const emojiPickerRef = ref<InstanceType<typeof EmojiPickerPanel> | null>(null);
const pendingThumbUrl = ref('');
const isComposing = ref(false);
const sendLaunching = ref(false);
let lastCompositionEndAt = 0;
let sendLaunchTimer: ReturnType<typeof setTimeout> | null = null;
let lastSelectionRange: { start: number; end: number } | null = null;

function updateSelectionSnapshot(): void {
  const el = textareaRef.value;
  if (!el) return;
  if (typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
    lastSelectionRange = {
      start: el.selectionStart,
      end: el.selectionEnd
    };
  }
}

const replyTargetSummary = computed(() =>
  formatMessageQuoteSummary(props.replyTarget, (k, p) => (p ? t(k, p) : t(k)))
);

function triggerSend(): void {
  if (!canSend.value) return;
  if (sendLaunchTimer) clearTimeout(sendLaunchTimer);
  sendLaunching.value = true;
  sendLaunchTimer = setTimeout(() => {
    sendLaunchTimer = null;
    sendLaunching.value = false;
  }, 190);
  emit('send');
}

function revokePendingThumb(): void {
  if (pendingThumbUrl.value) {
    URL.revokeObjectURL(pendingThumbUrl.value);
    pendingThumbUrl.value = '';
  }
}

watch(
  () => [props.pendingFile, props.isPendingImage, props.isPendingVideo] as const,
  ([file, isImg, isVid]) => {
    revokePendingThumb();
    if (file && isImg) {
      pendingThumbUrl.value = URL.createObjectURL(file);
    }
    if (file && (isImg || isVid)) {
      void nextTick(() => {
        captionInputRef.value?.focus();
      });
    }
  },
  { immediate: true }
);

const isCompactViewport = ref(typeof window !== 'undefined' && window.innerWidth <= 640);

function updateCompactViewport(): void {
  if (typeof window !== 'undefined') {
    isCompactViewport.value = window.innerWidth <= 640;
  }
}

onMounted(() => {
  updateCompactViewport();
  window.addEventListener('resize', updateCompactViewport, { passive: true });
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateCompactViewport);
  if (sendLaunchTimer) clearTimeout(sendLaunchTimer);
  revokePendingThumb();
});

const effectivePlaceholder = computed(() =>
  isCompactViewport.value ? t('chat.composerPlaceholderShort') : t('chat.composerPlaceholder')
);

const canSend = computed(() => {
  const trimmed = props.draftText.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_TEXT_LEN;
});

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

function autoResize(): void {
  const el = textareaRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
}

function onTextareaInput(event: Event): void {
  const el = event.target as HTMLTextAreaElement;
  const val = el.value;
  updateSelectionSnapshot();
  emit('update:draftText', val);
  emit('draft-input');
  void nextTick(autoResize);
}

function onCompositionStart(): void {
  isComposing.value = true;
}

function onCompositionEnd(event: CompositionEvent): void {
  isComposing.value = false;
  lastCompositionEndAt = Date.now();
  const val = (event.target as HTMLTextAreaElement | null)?.value ?? '';
  if (val !== props.draftText) {
    emit('update:draftText', val);
    emit('draft-input');
    void nextTick(autoResize);
  }
}

function isImeEnterEvent(event: KeyboardEvent): boolean {
  if (event.isComposing || isComposing.value) return true;
  if (event.key === 'Process' || event.keyCode === 229) return true;
  if (Date.now() - lastCompositionEndAt < 120) return true;
  return false;
}

function onCaptionEnter(event: KeyboardEvent): void {
  if (event.isComposing || event.key === 'Process' || event.keyCode === 229) {
    return;
  }
  event.preventDefault();
  emit('send-media');
}

function onTextareaKeydown(event: KeyboardEvent): void {
  if (
    event.key === 'ArrowUp' &&
    !props.draftText &&
    !props.editingTarget &&
    !isComposing.value &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    event.preventDefault();
    emit('edit-last-own');
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    if (isImeEnterEvent(event)) {
      return;
    }
    event.preventDefault();
    triggerSend();
  }
}

function onTextareaPaste(event: ClipboardEvent): void {
  const items = event.clipboardData?.items;
  if (!items) return;
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].kind === 'file') {
      const file = items[i].getAsFile();
      if (file) {
        event.preventDefault();
        emit('stage-file', file);
        return;
      }
    }
  }
}

function handleEmojiPopoverShow(): void {
  emojiPickerRef.value?.refreshRecents();
  if (!isCompactViewport.value) {
    void nextTick(() => {
      emojiPickerRef.value?.focusSearch();
    });
  }
}

function appendEmoji(emoji: string): void {
  const current = props.draftText;
  const el = textareaRef.value;
  let start = current.length;
  let end = current.length;

  if (el && document.activeElement === el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
    start = Math.min(current.length, Math.max(0, el.selectionStart));
    end = Math.min(current.length, Math.max(start, el.selectionEnd));
  } else if (lastSelectionRange) {
    start = Math.min(current.length, Math.max(0, lastSelectionRange.start));
    end = Math.min(current.length, Math.max(start, lastSelectionRange.end));
  } else if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number' && el.value === current) {
    start = Math.min(current.length, Math.max(0, el.selectionStart));
    end = Math.min(current.length, Math.max(start, el.selectionEnd));
  }

  const nextText = (current.slice(0, start) + emoji + current.slice(end)).slice(0, MAX_TEXT_LEN);
  const nextCaret = Math.min(nextText.length, start + emoji.length);
  lastSelectionRange = { start: nextCaret, end: nextCaret };

  emit('update:draftText', nextText);
  emit('draft-input');
  void nextTick(() => {
    autoResize();
    const target = textareaRef.value;
    if (target) {
      target.focus();
      try {
        target.setSelectionRange(nextCaret, nextCaret);
      } catch {
        // ignore synthetic test environments without selection range support
      }
    }
  });
}

function triggerFilePicker(): void {
  fileInputRef.value?.click();
}

function handleFileInputChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    emit('stage-file', file);
  }
  input.value = '';
}

function focusTextarea(): void {
  void nextTick(() => {
    autoResize();
    textareaRef.value?.focus();
  });
}

function clearTextarea(): void {
  isComposing.value = false;
  lastSelectionRange = null;
  const el = textareaRef.value;
  if (el) {
    el.value = '';
    el.style.height = 'auto';
  }
  void nextTick(autoResize);
}

watch(
  () => props.draftText,
  (val) => {
    if (val === '') {
      lastSelectionRange = null;
      if (textareaRef.value && textareaRef.value.value !== '' && !isComposing.value) {
        textareaRef.value.value = '';
      }
    }
    void nextTick(autoResize);
  }
);

defineExpose({ focusTextarea, autoResize, clearTextarea });
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.composer-stack {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.composer-panel-enter-active,
.composer-panel-leave-active {
  transition:
    max-height @dur-base @ease-out-expo,
    opacity @dur-base ease,
    transform @dur-base @ease-out-expo,
    padding @dur-base @ease-out-expo;
  overflow: hidden;
  max-height: 180px;
}

.composer-panel-enter-from,
.composer-panel-leave-to {
  max-height: 0;
  opacity: 0;
  transform: translateY(6px);
  padding-top: 0;
  padding-bottom: 0;
}

.composer-mode-enter-active {
  transition:
    opacity @dur-fast @ease-out-expo,
    transform @dur-fast @ease-out-expo;
}

.composer-mode-leave-active {
  transition: opacity 100ms ease;
}

.composer-mode-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.composer-mode-leave-to {
  opacity: 0;
}

.icon-btn-sm {
  position: relative;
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
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.composer-dock-row {
  padding: 0 24px;
  display: flex;
  justify-content: center;
}

.reply-bar {
  width: 100%;
  max-width: 820px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 14px;
  margin-bottom: 2px;
  border-radius: 14px;
  background: @composer-bg;
  backdrop-filter: blur(16px) saturate(160%);
  -webkit-backdrop-filter: blur(16px) saturate(160%);
  border: 1px solid @glass-border;
  border-left: 3px solid @accent-color;
  box-shadow: @bubble-shadow;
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

.hidden-file-input {
  display: none;
}

.attachment-bar {
  width: 100%;
  max-width: 820px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  margin-bottom: 4px;
  border-radius: 16px;
  background: @composer-bg;
  backdrop-filter: blur(16px) saturate(160%);
  -webkit-backdrop-filter: blur(16px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow;
}

.attachment-thumb {
  width: 56px;
  height: 56px;
  border-radius: 12px;
  object-fit: cover;
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow;
  flex-shrink: 0;
}

.attachment-video-badge {
  width: 56px;
  height: 56px;
  border-radius: 12px;
  background: radial-gradient(circle at 30% 25%, #1e3a8a 0%, #0f172a 75%);
  border: 1px solid @glass-border;
  color: #ffffff;
  box-shadow: @bubble-shadow;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.attachment-caption-input {
  width: 100%;
  border: 1px solid @border-color;
  border-radius: 999px;
  background-color: @composer-bg;
  color: @text-primary;
  font-family: inherit;
  font-size: 13px;
  padding: 6px 13px;
  outline: none;
  transition: border-color 0.14s ease, background-color 0.14s ease;

  &:focus {
    border-color: @accent-color;
    background-color: @bg-surface;
  }

  &::placeholder {
    color: @text-muted;
  }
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
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.compress-mode-chip {
  font-size: 11px;
  font-weight: 600;
  color: @verified-color;
  background-color: @verified-bg;
  padding: 2px 8px;
  border-radius: 999px;

  &.original {
    color: @accent-color;
    background-color: @accent-soft;
  }
}

.attachment-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.composer {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 10px;
  padding: 6px 24px calc(16px + env(safe-area-inset-bottom));
  background: linear-gradient(to top, @bg-page 68%, transparent);
  flex-shrink: 0;
}

.composer-inner-row {
  width: 100%;
  max-width: 820px;
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.batch-bar {
  align-items: center;
}

.batch-capsule {
  flex: 1;
  max-width: 820px;
  min-height: 46px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 5px 10px 5px 16px;
  border-radius: 26px;
  background: @composer-bg;
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow, @top-highlight;
}

.batch-info {
  font-size: 13.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: @text-primary;
}

.batch-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.batch-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 13px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;

  &:active:not(:disabled) {
    transform: scale(0.97);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }

  &.primary {
    background-color: @accent-color;
    color: #ffffff;

    &:hover:not(:disabled) {
      background-color: @accent-hover;
    }
  }

  &.danger {
    background-color: rgba(220, 38, 38, 0.1);
    color: @danger-color;

    &:hover:not(:disabled) {
      background-color: rgba(220, 38, 38, 0.18);
    }
  }

  &.ghost {
    background-color: @bg-surface;
    border-color: @border-color;
    color: @text-secondary;

    &:hover:not(:disabled) {
      background-color: @bg-hover;
      color: @text-primary;
    }
  }
}

.voice-recording-bar {
  flex: 1;
  max-width: 820px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-radius: 24px;
  background-color: @composer-bg;
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow, @top-highlight;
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

.voice-waveform {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  height: 18px;
  padding: 0 2px;
}

.wave-bar {
  width: 2.5px;
  height: 14px;
  border-radius: 999px;
  background-color: @danger-color;
  opacity: 0.78;
  transform-origin: center;
  animation: wave-bounce 0.9s ease-in-out infinite;
  animation-delay: calc(var(--bar-idx) * 0.1s);
}

@keyframes wave-bounce {
  0%,
  100% {
    transform: scaleY(0.3);
    opacity: 0.55;
  }
  50% {
    transform: scaleY(1);
    opacity: 1;
  }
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
  padding: 5px 9px;
  border-radius: 24px;
  background: @composer-bg;
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow, @top-highlight;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.18s ease;

  &:focus-within {
    border-color: @accent-color;
    background-color: @bg-surface;
    box-shadow: 0 0 0 3px @accent-soft, @bubble-shadow;
  }
}

.capsule-icon-btn {
  position: relative;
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
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.capsule-burn-btn.active {
    color: @burn-color;
    background-color: @burn-bg;
  }
}

.capsule-burn-badge {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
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

  &:placeholder-shown {
    overflow-y: hidden;
    text-overflow: ellipsis;
  }

  &::placeholder {
    color: @text-muted;
  }
}

.char-counter {
  position: absolute;
  right: 6px;
  bottom: 2px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: @text-muted;
}

.send-circle-btn {
  width: 42px;
  height: 42px;
  border: none;
  border-radius: 50%;
  background: linear-gradient(135deg, #2b82e6 0%, #1d6fd1 100%);
  color: #ffffff;
  box-shadow: 0 4px 12px rgba(43, 130, 230, 0.28);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    transform 160ms @ease-spring,
    box-shadow @dur-fast ease,
    opacity @dur-fast ease;

  &:hover:not(:disabled) {
    box-shadow: 0 6px 16px rgba(43, 130, 230, 0.38);
    transform: scale(1.05);
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.4;
    transform: scale(0.94);
    box-shadow: none;
    cursor: not-allowed;
  }

  &.is-launching {
    animation: send-btn-launch 190ms @ease-spring;
  }
}

@keyframes send-btn-launch {
  0%,
  100% {
    transform: scale(1);
  }
  45% {
    transform: scale(0.9) translateX(2px) translateY(-2px);
  }
}

.send-icon-pop-enter-active,
.send-icon-pop-leave-active {
  transition:
    transform 130ms @ease-spring,
    opacity 110ms ease;
}

.send-icon-pop-enter-from,
.send-icon-pop-leave-to {
  opacity: 0;
  transform: scale(0.65);
}

@media (max-width: 767px) {
  .composer-dock-row {
    padding: 0 10px;
  }

  .composer {
    padding: 6px 10px calc(10px + env(safe-area-inset-bottom));
  }

  .batch-bar {
    padding-bottom: calc(10px + env(safe-area-inset-bottom));
  }

  .attachment-bar {
    flex-wrap: wrap;
    padding: 10px 12px;
  }

  .attachment-actions {
    width: 100%;
    justify-content: flex-end;
  }
}

@media (max-width: 480px) {
  .batch-capsule {
    flex-wrap: wrap;
    padding: 8px 12px;
    border-radius: 18px;
  }

  .batch-actions {
    width: 100%;
    justify-content: flex-end;
  }
}

@media (max-width: 420px) {
  .composer-capsule {
    gap: 2px;
    padding: 4px 6px;
  }

  .capsule-icon-btn {
    min-width: 30px;
    height: 30px;
    padding: 0 5px;
  }
}

@media (pointer: coarse) {
  .send-circle-btn {
    width: 44px;
    height: 44px;
  }

  .capsule-icon-btn::after {
    content: '';
    position: absolute;
    inset: -7px -3px;
  }

  .icon-btn-sm::after {
    content: '';
    position: absolute;
    inset: -8px;
  }
}
</style>
