<template>
  <el-drawer
    :model-value="modelValue"
    :title="isSavedMessages ? t('safety.tabMedia') : t('safety.title')"
    size="380px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div v-if="conversation" class="drawer-content">
      <div class="peer-card-block">
        <div class="peer-card">
          <UserAvatar
            :src="conversation.peerAvatar"
            :name="displayPeerName"
            :seed="conversation.peerId"
            :saved="Boolean(isSavedMessages)"
            :verified="Boolean(conversation.safetyVerifiedDigits)"
            :size="46"
          />
          <div class="peer-card-meta">
            <div class="peer-name">
              {{ displayPeerName }}
            </div>
            <div class="peer-handle">
              {{ isSavedMessages ? t('savedMessages.subtitle') : `@${conversation.peerUsername}` }}
            </div>
            <div
              v-if="!isSavedMessages && currentRemark && conversation.peerNickname"
              class="peer-orig-nick"
            >
              {{ t('safety.remarkOriginalNick', { name: conversation.peerNickname }) }}
            </div>
          </div>
          <button
            v-if="!isSavedMessages"
            type="button"
            class="remark-edit-pill"
            data-testid="peer-remark-trigger"
            @click="toggleRemarkEditor"
          >
            <ChatIcon name="edit-2" :size="12" />
            <span>{{ t('safety.remarkEditBtn') }}</span>
          </button>
        </div>

        <Transition name="fold-panel">
          <div v-if="!isSavedMessages && remarkEditing" class="remark-editor-box">
            <label class="remark-label" for="peer-remark-field">{{ t('safety.remarkLabel') }}</label>
            <div class="remark-input-row">
              <input
                id="peer-remark-field"
                ref="remarkInputRef"
                v-model="remarkDraft"
                type="text"
                maxlength="32"
                class="remark-native-input"
                data-testid="peer-remark-input"
                :placeholder="t('safety.remarkPlaceholder')"
                @keydown.enter.prevent="handleSaveRemark"
                @keydown="handleRemarkKeydown"
              >
              <button
                type="button"
                class="remark-action-btn primary"
                data-testid="peer-remark-save-btn"
                @click="handleSaveRemark"
              >
                {{ t('safety.remarkSaveBtn') }}
              </button>
              <button
                v-if="currentRemark"
                type="button"
                class="remark-action-btn"
                data-testid="peer-remark-clear-btn"
                @click="handleClearRemark"
              >
                {{ t('safety.remarkClearBtn') }}
              </button>
            </div>
          </div>
        </Transition>
      </div>

      <div v-if="!isSavedMessages" class="drawer-tabs">
        <button
          type="button"
          class="drawer-tab-btn"
          :class="{ active: activeTab === 'security' }"
          data-testid="drawer-tab-security"
          @click="activeTab = 'security'"
        >
          {{ t('safety.tabSecurity') }}
        </button>
        <button
          type="button"
          class="drawer-tab-btn"
          :class="{ active: activeTab === 'media' }"
          data-testid="drawer-tab-media"
          @click="switchToMediaTab"
        >
          {{ t('safety.tabMedia') }}
        </button>
      </div>

      <Transition name="drawer-tab-fade" mode="out-in">
        <!-- 标签 1：安全与验证（保留现有 60 位安全码与二维码） -->
        <div v-if="activeTab === 'security'" key="tab-security" class="drawer-tab-panel">
          <div class="e2ee-badge">
            <div class="e2ee-badge-head">
              <span class="e2ee-shield-pill">
                <ChatIcon name="shield-e2ee" :size="17" />
              </span>
              <strong>{{ t('safety.e2eeEnabled') }}</strong>
            </div>
            <p>{{ t('safety.e2eeDesc') }}</p>
          </div>

          <section class="safety-section">
            <div class="section-header">
              <span>{{ t('safety.safetyNumberLabel') }}</span>
              <button
                v-if="safetyInfo"
                type="button"
                class="copy-digits-chip"
                :class="{ 'is-copied': digitsCopied }"
                data-testid="copy-safety-digits-btn"
                @click="copyDigits"
              >
                <ChatIcon :name="digitsCopied ? 'check' : 'copy'" :size="12" />
                <span>{{ digitsCopied ? t('common.copied') : t('safety.copyDigits') }}</span>
              </button>
            </div>

            <div
              v-if="loading"
              class="safety-skeleton"
              data-testid="safety-skeleton"
              aria-busy="true"
              :aria-label="t('safety.computing')"
            >
              <div class="qr-skeleton-wrap">
                <div class="skeleton-shimmer qr-skeleton-box" />
              </div>
              <div class="digits-skeleton-grid">
                <span v-for="idx in 12" :key="idx" class="skeleton-shimmer digit-skeleton-pill" />
              </div>
            </div>

            <div v-else-if="errorMsg" class="safety-error-box" data-testid="safety-error-box">
              <el-alert
                :title="errorMsg"
                type="warning"
                :closable="false"
                show-icon
              />
              <button
                type="button"
                class="safety-retry-btn"
                data-testid="retry-safety-btn"
                @click="loadSafetyNumber"
              >
                <ChatIcon name="refresh-cw" :size="14" />
                <span>{{ t('safety.retryBtn') }}</span>
              </button>
            </div>

            <template v-else-if="safetyInfo">
              <div class="qr-wrap">
                <img :src="safetyInfo.qrDataUrl" :alt="t('safety.safetyNumberLabel')" class="qr-img">
              </div>

              <div class="digits-grid" :aria-label="t('safety.safetyNumberLabel')">
                <span v-for="(grp, idx) in safetyInfo.groups" :key="idx" class="digit-group">
                  {{ grp }}
                </span>
              </div>

              <p class="verify-tip">{{ t('safety.verifyTip') }}</p>

              <div class="verify-action-wrap">
                <div v-if="isSafetyVerified" class="verified-status-pill">
                  <ChatIcon name="shield-verified" :size="16" />
                  <span>{{ t('safety.verifiedBadge') }}</span>
                </div>
                <button
                  type="button"
                  class="verify-toggle-btn"
                  :class="{ verified: isSafetyVerified }"
                  data-testid="toggle-safety-verified-btn"
                  @click="toggleSafetyVerified"
                >
                  <ChatIcon :name="isSafetyVerified ? 'x' : 'check'" :size="15" />
                  <span>{{ isSafetyVerified ? t('safety.unmarkVerified') : t('safety.markVerified') }}</span>
                </button>
              </div>
            </template>

            <div v-else class="safety-error-box" data-testid="safety-empty-fallback">
              <el-alert
                :title="t('safety.loadFailed')"
                type="info"
                :closable="false"
                show-icon
              />
              <button
                type="button"
                class="safety-retry-btn"
                data-testid="retry-safety-btn"
                @click="loadSafetyNumber"
              >
                <ChatIcon name="refresh-cw" :size="14" />
                <span>{{ t('safety.retryBtn') }}</span>
              </button>
            </div>

            <div v-if="conversation" class="session-reset-wrap">
              <button
                type="button"
                class="session-reset-btn danger-subtle"
                data-testid="clear-chat-history-btn"
                @click="handleClearChatHistory"
              >
                <ChatIcon name="trash" :size="14" />
                <span>{{ t('safety.clearHistoryBtn') }}</span>
              </button>
              <button
                v-if="!isSavedMessages"
                type="button"
                class="session-reset-btn"
                data-testid="reset-crypto-session-btn"
                :disabled="resettingSession"
                @click="handleResetCryptoSession"
              >
                <ChatIcon name="refresh-cw" :size="14" />
                <span>{{ t('safety.resetSessionBtn') }}</span>
              </button>
            </div>
          </section>
        </div>

        <!-- 标签 2：纯本地零知识会话媒体库 -->
        <div v-else key="tab-media" class="drawer-tab-panel">
          <div class="media-subtabs">
            <button
              type="button"
              class="subtab-btn"
              :class="{ active: mediaCategory === 'image' }"
              @click="selectMediaCategory('image')"
            >
              {{ t('safety.mediaTabImages') }}
            </button>
            <button
              type="button"
              class="subtab-btn"
              :class="{ active: mediaCategory === 'video' }"
              data-testid="media-subtab-video"
              @click="selectMediaCategory('video')"
            >
              {{ t('safety.mediaTabVideos') }}
            </button>
            <button
              type="button"
              class="subtab-btn"
              :class="{ active: mediaCategory === 'file' }"
              @click="selectMediaCategory('file')"
            >
              {{ t('safety.mediaTabFiles') }}
            </button>
            <button
              type="button"
              class="subtab-btn"
              :class="{ active: mediaCategory === 'audio' }"
              @click="selectMediaCategory('audio')"
            >
              {{ t('safety.mediaTabAudio') }}
            </button>
          </div>

          <div
            v-if="mediaLoading && mediaCategory === 'image'"
            class="media-image-grid"
            data-testid="media-skeleton-grid"
            aria-busy="true"
            :aria-label="t('common.loading')"
          >
            <div v-for="idx in 6" :key="idx" class="media-grid-cell skeleton-cell">
              <div class="skeleton-shimmer skeleton-fill" />
            </div>
          </div>
          <div
            v-else-if="mediaLoading"
            class="media-row-list"
            data-testid="media-skeleton-list"
            aria-busy="true"
            :aria-label="t('common.loading')"
          >
            <div v-for="idx in 4" :key="idx" class="media-row-item">
              <div class="skeleton-shimmer media-row-icon-skeleton" />
              <div class="media-row-info skeleton-lines">
                <div class="skeleton-shimmer skeleton-line-lg" />
                <div class="skeleton-shimmer skeleton-line-sm" />
              </div>
            </div>
          </div>
          <div v-else-if="mediaItems.length === 0" class="loading-box">{{ t('safety.mediaEmpty') }}</div>

          <!-- 图片网格 -->
          <div v-else-if="mediaCategory === 'image'" class="media-image-grid">
            <button
              v-for="msg in mediaItems"
              :key="msg.id"
              type="button"
              class="media-grid-cell"
              :disabled="decryptingIds[msg.id]"
              @click="handleOpenSharedImage(msg)"
            >
              <img
                v-if="!msg.isViewOnce && resolveSharedImageUrl(msg.id)"
                :src="resolveSharedImageUrl(msg.id)"
                :alt="msg.plaintextPayload.media?.name || ''"
                loading="lazy"
                decoding="async"
                class="grid-thumb"
              >
              <div v-else class="grid-placeholder">
                <ChatIcon :name="msg.isViewOnce ? 'eye' : 'image'" :size="20" />
                <span class="grid-label">
                  {{
                    decryptingIds[msg.id]
                      ? t('common.loading')
                      : msg.isViewOnce
                        ? t('chat.viewOnceCheckbox')
                        : t('safety.mediaDecryptPreview')
                  }}
                </span>
              </div>
            </button>
          </div>

          <!-- 文件、短视频与语音列表 -->
          <div v-else class="media-row-list">
            <div v-for="msg in mediaItems" :key="msg.id" class="media-row-item">
              <div
                v-if="mediaCategory === 'video' && msg.plaintextPayload.media?.thumb_b64"
                class="media-row-thumb-wrap"
                data-testid="shared-video-thumb"
              >
                <img
                  :src="msg.plaintextPayload.media.thumb_b64"
                  :alt="msg.plaintextPayload.media?.name || ''"
                  loading="lazy"
                  decoding="async"
                  class="media-row-thumb"
                >
                <span class="media-row-play-badge" aria-hidden="true">
                  <ChatIcon name="play" :size="10" />
                </span>
              </div>
              <div v-else class="media-row-icon">
                <ChatIcon
                  :name="mediaCategory === 'audio' ? 'mic' : mediaCategory === 'video' ? 'video' : 'file-text'"
                  :size="18"
                />
              </div>
              <div class="media-row-info">
                <div class="media-row-name">
                  {{
                    msg.plaintextPayload.media?.name ||
                      (mediaCategory === 'video' ? t('media.videoLabel') : t('media.voiceLabel'))
                  }}
                </div>
                <div class="media-row-meta">
                  <span>
                    {{
                      mediaCategory === 'audio'
                        ? formatAudioDuration(msg.plaintextPayload.media?.duration_sec ?? 0)
                        : formatFileSize(msg.plaintextPayload.media?.size ?? 0)
                    }}
                  </span>
                  <template v-if="mediaCategory === 'video' && msg.plaintextPayload.media?.duration_sec">
                    <span>·</span>
                    <span>{{ formatAudioDuration(msg.plaintextPayload.media.duration_sec) }}</span>
                  </template>
                  <span>·</span>
                  <span>{{ formatDateLabel(msg.createdAt) }}</span>
                </div>
              </div>
              <div class="media-row-actions">
                <button
                  type="button"
                  class="row-action-btn"
                  @click="handleLocate(msg.id)"
                >
                  {{ t('safety.mediaLocate') }}
                </button>
                <button
                  v-if="mediaCategory === 'file' || mediaCategory === 'video'"
                  type="button"
                  class="row-action-btn primary"
                  :disabled="decryptingIds[msg.id]"
                  @click="handleDownloadSharedFile(msg)"
                >
                  {{ t('media.decryptDownload') }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { getActiveSignalProvider } from '@/crypto/index';
import {
  decryptMediaBytes,
  formatAudioDuration,
  formatFileSize
} from '@/crypto/mediaCrypto';
import { downloadEncryptedBlob, requestPresignDownload } from '@/api/media';
import { getMediaObjectUrl, registerMediaObjectUrl } from '@/utils/mediaUrlRegistry';
import { extractApiErrorMessage } from '@/api/http';
import type { SharedMediaCategory } from '@/db/messageDao';
import type { LocalConversation } from '@/types/contact';
import type { SafetyNumberInfo } from '@/types/crypto';
import type { LocalMessage } from '@/types/message';
import { logger } from '@/utils/logger';

const props = defineProps<{
  modelValue: boolean;
  conversation: LocalConversation | null;
  isSavedMessages?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'locate-message', messageId: string): void;
  (e: 'open-lightbox', payload: { url: string; fileName: string; viewOnce: boolean; message: LocalMessage }): void;
}>();

const { t } = useI18n();
const store = useStore();

const activeTab = ref<'security' | 'media'>('security');
const mediaCategory = ref<SharedMediaCategory>('image');
const mediaLoading = ref(false);
const mediaItems = ref<LocalMessage[]>([]);
const decryptedImageUrls = reactive<Record<string, string>>({});
const decryptingIds = reactive<Record<string, boolean>>({});

const loading = ref(false);
const errorMsg = ref('');
const safetyInfo = ref<SafetyNumberInfo | null>(null);
const resettingSession = ref(false);
const remarkEditing = ref(false);
const remarkDraft = ref('');
const remarkInputRef = ref<HTMLInputElement | null>(null);
const digitsCopied = ref(false);
let digitsCopiedTimer: ReturnType<typeof setTimeout> | null = null;
let safetyRequestSeq = 0;
let mediaRequestSeq = 0;

function resolveSharedImageUrl(msgId: string): string {
  return decryptedImageUrls[msgId] || getMediaObjectUrl(msgId) || '';
}

const currentRemark = computed(() => {
  if (!props.conversation || props.isSavedMessages) return '';
  const getter = store.getters.peerRemark as ((id: number) => string) | undefined;
  if (typeof getter === 'function') {
    const r = getter(props.conversation.peerId);
    if (r) return r;
  }
  return props.conversation.remark ?? '';
});

const displayPeerName = computed(() => {
  if (props.isSavedMessages) return t('savedMessages.title');
  if (!props.conversation) return '';
  return (
    currentRemark.value ||
    props.conversation.peerNickname ||
    props.conversation.peerUsername
  );
});

function toggleRemarkEditor(): void {
  remarkEditing.value = !remarkEditing.value;
  if (remarkEditing.value) {
    remarkDraft.value = currentRemark.value;
    void nextTick(() => {
      remarkInputRef.value?.focus();
      remarkInputRef.value?.select();
    });
  }
}

function handleRemarkKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' || event.key === 'Esc') {
    event.preventDefault();
    event.stopPropagation();
    remarkEditing.value = false;
  }
}

async function handleSaveRemark(): Promise<void> {
  if (!props.conversation || props.isSavedMessages) return;
  await store.dispatch('setPeerRemark', {
    peerId: props.conversation.peerId,
    remark: remarkDraft.value
  });
  remarkEditing.value = false;
  ElMessage.success(t('safety.remarkSaved'));
}

async function handleClearRemark(): Promise<void> {
  if (!props.conversation || props.isSavedMessages) return;
  remarkDraft.value = '';
  await store.dispatch('setPeerRemark', {
    peerId: props.conversation.peerId,
    remark: ''
  });
  remarkEditing.value = false;
  ElMessage.success(t('safety.remarkSaved'));
}

async function handleClearChatHistory(): Promise<void> {
  if (!props.conversation) return;
  try {
    await ElMessageBox.confirm(
      t('chat.clearHistoryConfirmBody', { name: displayPeerName.value }),
      t('chat.clearHistoryConfirmTitle'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    );
  } catch {
    return;
  }
  await store.dispatch('clearConversationMessages', props.conversation.peerId);
  mediaItems.value = [];
  ElMessage.success(t('chat.clearHistorySuccess'));
}

const isSafetyVerified = computed(() => {
  if (!props.conversation?.safetyVerifiedDigits || !safetyInfo.value) return false;
  return props.conversation.safetyVerifiedDigits === safetyInfo.value.digits;
});

async function toggleSafetyVerified(): Promise<void> {
  if (!props.conversation || !safetyInfo.value) return;
  const nextDigits = isSafetyVerified.value ? null : safetyInfo.value.digits;
  await store.dispatch('setSafetyVerified', {
    peerId: props.conversation.peerId,
    digits: nextDigits
  });
  ElMessage.success(nextDigits ? t('safety.verifiedSuccess') : t('safety.unverifiedSuccess'));
}

async function handleResetCryptoSession(): Promise<void> {
  if (!props.conversation || resettingSession.value) return;
  try {
    await ElMessageBox.confirm(
      t('safety.resetSessionConfirmDesc'),
      t('safety.resetSessionConfirmTitle'),
      {
        confirmButtonText: t('safety.resetSessionConfirmBtn'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    );
  } catch (err) {
    if (err === 'cancel' || err === 'close') return;
    return;
  }

  resettingSession.value = true;
  try {
    await store.dispatch('resetPeerCryptoSession', props.conversation.peerId);
    ElMessage.success(t('safety.resetSessionSuccess'));
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('safety.resetSessionFailed')));
    logger.warn(
      'safety_number',
      'reset_session',
      '重置加密会话失败',
      { peer_id: props.conversation.peerId },
      err
    );
  } finally {
    resettingSession.value = false;
  }
}

function formatDateLabel(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function loadSafetyNumber(): Promise<void> {
  if (!props.modelValue || !props.conversation || props.isSavedMessages) return;
  const seq = ++safetyRequestSeq;
  const targetPeerId = props.conversation.peerId;
  loading.value = true;
  errorMsg.value = '';
  safetyInfo.value = null;

  try {
    const provider = getActiveSignalProvider();
    if (!provider) {
      throw new Error(t('safety.cryptoNotReady'));
    }
    const result = await provider.getSafetyNumber(targetPeerId);
    if (seq !== safetyRequestSeq || !props.modelValue || props.conversation?.peerId !== targetPeerId) {
      return;
    }
    safetyInfo.value = result;
  } catch (err) {
    if (seq !== safetyRequestSeq || !props.modelValue || props.conversation?.peerId !== targetPeerId) {
      return;
    }
    errorMsg.value = extractApiErrorMessage(err, t('safety.loadFailed'));
    logger.warn(
      'safety_number',
      'compute',
      '获取安全码失败',
      { peer_id: targetPeerId },
      err
    );
  } finally {
    if (seq === safetyRequestSeq) {
      loading.value = false;
    }
  }
}

async function loadSharedMedia(): Promise<void> {
  if (!props.modelValue || !props.conversation) return;
  const seq = ++mediaRequestSeq;
  const targetPeerId = props.conversation.peerId;
  const targetCategory = mediaCategory.value;
  mediaLoading.value = true;
  try {
    const list = (await store.dispatch('listSharedMedia', {
      peerId: targetPeerId,
      category: targetCategory,
      limit: 100
    })) as LocalMessage[];
    if (
      seq !== mediaRequestSeq ||
      !props.modelValue ||
      props.conversation?.peerId !== targetPeerId ||
      mediaCategory.value !== targetCategory
    ) {
      return;
    }
    mediaItems.value = list;

    if (targetCategory === 'image') {
      for (const item of list) {
        if (!item.isViewOnce) {
          const cached = getMediaObjectUrl(item.id);
          if (cached) {
            decryptedImageUrls[item.id] = cached;
          }
        }
      }
    }
  } finally {
    if (seq === mediaRequestSeq) {
      mediaLoading.value = false;
    }
  }
}

function switchToMediaTab(): void {
  activeTab.value = 'media';
  void loadSharedMedia();
}

function selectMediaCategory(cat: SharedMediaCategory): void {
  mediaCategory.value = cat;
  void loadSharedMedia();
}

async function decryptMediaBlob(msg: LocalMessage): Promise<Blob> {
  const media = msg.plaintextPayload.media;
  if (!media) {
    throw new Error(t('media.keyMissing'));
  }
  const presign = await requestPresignDownload(media.object_key);
  const cipherBuf = await downloadEncryptedBlob(presign.download_url);
  const plainBuf = await decryptMediaBytes(cipherBuf, {
    fileKeyB64: media.file_key_b64,
    ivB64: media.iv_b64,
    expectedSha256Hex: media.sha256
  });
  return new Blob([plainBuf], { type: media.mime || 'application/octet-stream' });
}

async function handleOpenSharedImage(msg: LocalMessage): Promise<void> {
  const media = msg.plaintextPayload.media;
  if (!media || decryptingIds[msg.id]) return;

  const existingUrl = resolveSharedImageUrl(msg.id);
  if (!msg.isViewOnce && existingUrl) {
    decryptedImageUrls[msg.id] = existingUrl;
    emit('open-lightbox', {
      url: existingUrl,
      fileName: media.name,
      viewOnce: false,
      message: msg
    });
    return;
  }

  decryptingIds[msg.id] = true;
  try {
    const blob = await decryptMediaBlob(msg);
    const url = URL.createObjectURL(blob);
    if (!msg.isViewOnce) {
      registerMediaObjectUrl(msg.id, url);
      decryptedImageUrls[msg.id] = url;
    }
    emit('open-lightbox', {
      url,
      fileName: media.name,
      viewOnce: msg.isViewOnce,
      message: msg
    });
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('media.decryptImageFailed')));
    logger.warn('shared_media', 'decrypt_image', '会话媒体库解密图片失败', { msg_id: msg.id }, err);
  } finally {
    decryptingIds[msg.id] = false;
  }
}

async function handleDownloadSharedFile(msg: LocalMessage): Promise<void> {
  const media = msg.plaintextPayload.media;
  if (!media || decryptingIds[msg.id]) return;

  decryptingIds[msg.id] = true;
  try {
    const blob = await decryptMediaBlob(msg);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = media.name || 'download.bin';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('media.decryptFileFailed')));
    logger.warn('shared_media', 'decrypt_file', '会话媒体库解密文件失败', { msg_id: msg.id }, err);
  } finally {
    decryptingIds[msg.id] = false;
  }
}

function handleLocate(messageId: string): void {
  emit('update:modelValue', false);
  emit('locate-message', messageId);
}

async function copyDigits(): Promise<void> {
  if (!safetyInfo.value) return;
  try {
    await navigator.clipboard.writeText(safetyInfo.value.groups.join(' '));
    digitsCopied.value = true;
    if (digitsCopiedTimer) clearTimeout(digitsCopiedTimer);
    digitsCopiedTimer = setTimeout(() => {
      digitsCopiedTimer = null;
      digitsCopied.value = false;
    }, 1600);
    ElMessage.success(t('safety.safetyCopied'));
  } catch {
    ElMessage.warning(t('common.clipboardDenied'));
  }
}

onBeforeUnmount(() => {
  if (digitsCopiedTimer) clearTimeout(digitsCopiedTimer);
});

watch(
  () => [props.modelValue, props.conversation?.peerId, props.isSavedMessages],
  () => {
    remarkEditing.value = false;
    if (!props.modelValue) {
      safetyRequestSeq += 1;
      mediaRequestSeq += 1;
      loading.value = false;
      mediaLoading.value = false;
      return;
    }
    if (props.isSavedMessages) {
      activeTab.value = 'media';
      void loadSharedMedia();
    } else {
      void loadSafetyNumber();
      if (activeTab.value === 'media') {
        void loadSharedMedia();
      }
    }
  },
  { immediate: true }
);
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.drawer-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.peer-card-block {
  padding-bottom: 12px;
  border-bottom: 1px solid @border-color;
}

.peer-card {
  display: flex;
  align-items: center;
  gap: 12px;
}

.peer-card-meta {
  flex: 1;
  min-width: 0;
}

.peer-orig-nick {
  margin-top: 2px;
  font-size: 11.5px;
  color: @text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.remark-edit-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background-color: @bg-subtle;
  color: @text-secondary;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    border-color @dur-fast ease;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.remark-editor-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: @radius-md;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
}

.remark-label {
  display: block;
  font-size: 11.5px;
  font-weight: 600;
  color: @text-secondary;
  margin-bottom: 6px;
}

.remark-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.remark-native-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @text-primary;
  font-family: inherit;
  font-size: 12.5px;
  outline: none;

  &:focus {
    border-color: @accent-color;
    box-shadow: 0 0 0 2px @accent-soft;
  }
}

.remark-action-btn {
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @text-secondary;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &.primary {
    border-color: transparent;
    background-color: @accent-color;
    color: #ffffff;

    &:hover {
      background-color: @accent-hover;
    }
  }
}

.peer-name {
  font-size: 15px;
  font-weight: 600;
  color: @text-primary;
}

.peer-handle {
  font-size: 12px;
  color: @text-muted;
}

.drawer-tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  border-radius: 12px;
}

.drawer-tab-btn {
  flex: 1;
  border: none;
  background: transparent;
  padding: 6px 10px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
  color: @text-secondary;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;

  &:hover {
    color: @text-primary;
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

.e2ee-badge {
  background-color: @verified-bg;
  border: 1px solid @glass-border;
  border-radius: @radius-lg;
  padding: 13px 14px;
  color: @text-primary;

  .e2ee-badge-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }

  .e2ee-shield-pill {
    width: 28px;
    height: 28px;
    border-radius: 9px;
    background: linear-gradient(135deg, #10b981 0%, #059669 100%);
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-shadow: 0 3px 10px @verified-glow;
  }

  strong {
    display: block;
    font-size: 13.5px;
    font-weight: 700;
    color: @text-primary;
  }

  p {
    margin: 0;
    font-size: 12px;
    line-height: 1.55;
    color: @text-secondary;
  }
}

.safety-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
}

.drawer-tab-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.drawer-tab-fade-enter-active {
  transition:
    opacity @dur-fast @ease-out-expo,
    transform @dur-fast @ease-out-expo;
}

.drawer-tab-fade-leave-active {
  transition: opacity 110ms ease;
}

.drawer-tab-fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.drawer-tab-fade-leave-to {
  opacity: 0;
}

.skeleton-shimmer {
  position: relative;
  overflow: hidden;
  background-color: @bg-subtle;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    transform: translateX(-100%);
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgba(255, 255, 255, 0.16) 50%,
      transparent 100%
    );
    animation: skeleton-sweep 1.35s ease-in-out infinite;
  }
}

@keyframes skeleton-sweep {
  100% {
    transform: translateX(100%);
  }
}

.safety-skeleton {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.qr-skeleton-wrap {
  display: flex;
  justify-content: center;
  padding: 14px;
  border-radius: @radius-lg;
  background-color: @bg-surface;
  border: 1px solid @glass-border;
}

.qr-skeleton-box {
  width: 200px;
  height: 200px;
  border-radius: @radius-md;
}

.digits-skeleton-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 14px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-lg;
}

.digit-skeleton-pill {
  height: 22px;
  border-radius: 6px;
}

.skeleton-cell {
  cursor: default;
  pointer-events: none;
}

.skeleton-fill {
  width: 100%;
  height: 100%;
}

.media-row-icon-skeleton {
  width: 34px;
  height: 34px;
  border-radius: @radius-sm;
  flex-shrink: 0;
}

.skeleton-lines {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.skeleton-line-lg {
  height: 13px;
  width: 68%;
  border-radius: 6px;
}

.skeleton-line-sm {
  height: 10px;
  width: 42%;
  border-radius: 6px;
}

.loading-box {
  padding: 24px 0;
  text-align: center;
  font-size: 13px;
  color: @text-muted;
}

.safety-error-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.safety-retry-btn {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background-color: @bg-subtle;
  color: @text-primary;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;

  &:hover {
    background-color: @bg-hover;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.session-reset-wrap {
  margin-top: 6px;
  padding-top: 12px;
  border-top: 1px solid @border-subtle;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.session-reset-btn.danger-subtle:hover:not(:disabled) {
  border-color: rgba(239, 68, 68, 0.42);
  background-color: @danger-soft;
  color: @danger-color;
}

.session-reset-btn {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background: transparent;
  color: @text-secondary;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color @dur-fast ease,
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring,
    opacity @dur-fast ease;

  &:hover:not(:disabled) {
    border-color: rgba(245, 158, 11, 0.45);
    background-color: rgba(245, 158, 11, 0.08);
    color: #f59e0b;
  }

  &:active:not(:disabled) {
    transform: scale(0.97);
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.qr-wrap {
  display: flex;
  justify-content: center;
  padding: 14px;
  background-color: #ffffff;
  border: 1px solid @glass-border;
  border-radius: @radius-lg;
  box-shadow: @bubble-shadow;
}

.qr-img {
  width: 200px;
  height: 200px;
  display: block;
}

.digits-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 14px;
  background-color: @bg-subtle;
  border: 1px solid @border-color;
  border-radius: @radius-lg;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
  text-align: center;
}

.digit-group {
  letter-spacing: 1px;
  padding: 3px 4px;
  border-radius: 6px;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease;

  &:hover {
    background-color: @bg-hover;
    color: @accent-color;
  }
}

.verify-tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: @text-secondary;
}

.verify-action-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 2px;
}

.verified-status-pill {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background-color: @verified-bg;
  color: @verified-color;
  font-size: 12px;
  font-weight: 600;
}

.verify-toggle-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  padding: 9px 14px;
  border-radius: 999px;
  border: 1px solid @verified-color;
  background-color: @verified-color;
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.14s ease, background-color 0.14s ease;

  &:hover {
    opacity: 0.9;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.verified {
    background-color: transparent;
    border-color: @border-color;
    color: @text-secondary;

    &:hover {
      background-color: @bg-hover;
      color: @text-primary;
    }
  }
}

.media-subtabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  background-color: @bg-subtle;
  border-radius: 12px;
  border: 1px solid @border-subtle;
}

.subtab-btn {
  flex: 1;
  border: none;
  background-color: transparent;
  color: @text-secondary;
  font-size: 12.5px;
  font-weight: 600;
  padding: 6px 8px;
  border-radius: 9px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;

  &.active {
    color: @text-primary;
    background-color: @seg-active-bg;
    box-shadow: @seg-active-shadow;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.media-image-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.media-grid-cell {
  aspect-ratio: 1 / 1;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  padding: 0;
  overflow: hidden;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  contain: layout paint;
  transition: border-color @dur-fast ease;

  &:hover {
    border-color: @accent-color;

    .grid-thumb {
      transform: scale(1.04);
    }
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.grid-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform @dur-base @ease-out-expo;
}

.grid-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  color: @text-secondary;
  padding: 6px;
}

.grid-label {
  font-size: 10.5px;
  line-height: 1.2;
  text-align: center;
}

.media-row-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.media-row-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  background-color: @bg-surface;
}

.media-row-icon {
  width: 38px;
  height: 38px;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  color: @accent-color;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.media-row-thumb-wrap {
  position: relative;
  width: 38px;
  height: 38px;
  border-radius: @radius-sm;
  overflow: hidden;
  background-color: #0f172a;
  flex-shrink: 0;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
}

.media-row-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.media-row-play-badge {
  position: absolute;
  inset: auto 3px 3px auto;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.72);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.copy-digits-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background-color: @bg-subtle;
  color: @accent-color;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    background-color: @accent-soft;
    border-color: rgba(59, 130, 246, 0.32);
  }

  &:active {
    transform: scale(0.96);
  }

  &.is-copied {
    background-color: @verified-bg;
    border-color: rgba(16, 185, 129, 0.38);
    color: @verified-color;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.media-row-info {
  flex: 1;
  min-width: 0;
}

.media-row-name {
  font-size: 13px;
  font-weight: 500;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-row-meta {
  display: flex;
  gap: 5px;
  font-size: 11px;
  color: @text-muted;
  margin-top: 2px;
}

.media-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.row-action-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid @border-color;
  border-radius: 999px;
  background-color: @bg-subtle;
  color: @text-secondary;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:active:not(:disabled) {
    transform: scale(0.95);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.primary {
    border-color: rgba(59, 130, 246, 0.25);
    background-color: @accent-soft;
    color: @accent-color;

    &:hover:not(:disabled) {
      background-color: @accent-color;
      color: #ffffff;
      border-color: transparent;
    }
  }

  &:disabled {
    opacity: 0.55;
    cursor: wait;
  }
}
</style>
