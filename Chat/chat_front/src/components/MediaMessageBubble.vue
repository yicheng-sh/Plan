<template>
  <div class="media-bubble" :class="{ 'is-shimmering': isShimmering }">
    <!-- 单次查看图片 -->
    <template v-if="message.isViewOnce">
      <div v-if="message.viewOnceConsumed || !media" class="view-once-consumed">
        <ChatIcon name="flame" :size="14" />
        <span>{{ t('media.viewOnceConsumed') }}</span>
      </div>
      <div v-else class="view-once-ready">
        <button
          type="button"
          class="view-once-btn"
          :disabled="loading"
          @click="handleOpenViewOnce"
        >
          <ChatIcon name="eye" :size="16" />
          <span>{{ loading ? t('media.decrypting', { pct: progress }) : t('media.viewOnceReady') }}</span>
        </button>
        <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
      </div>
    </template>

    <!-- 加密语音条 -->
    <template v-else-if="message.contentType === 'audio' && media">
      <div class="voice-card">
        <button
          type="button"
          class="voice-play-btn"
          :class="{ playing: audioPlaying }"
          :disabled="loading"
          :aria-label="t('media.voiceLabel')"
          @click="handleToggleVoice"
        >
          <ChatIcon v-if="loading" name="clock" :size="16" />
          <ChatIcon v-else-if="audioPlaying" name="pause" :size="15" />
          <ChatIcon v-else name="play" :size="15" />
        </button>

        <div class="voice-body">
          <div
            class="voice-waveform"
            role="slider"
            :aria-valuenow="Math.round(audioProgressPct)"
            aria-valuemin="0"
            aria-valuemax="100"
            @click="handleSeekAudio"
          >
            <span
              v-for="(barPct, idx) in waveformBars"
              :key="idx"
              class="wave-bar"
              :class="{ played: isBarPlayed(idx) }"
              :style="{ height: `${barPct}%` }"
            />
          </div>
          <div class="voice-meta">
            <span class="voice-time">{{ loading ? t('media.decrypting', { pct: progress }) : voiceTimeText }}</span>
            <button
              type="button"
              class="voice-speed-btn"
              data-testid="voice-speed-btn"
              :title="t('media.speedTip')"
              @click.stop="cyclePlaybackRate"
            >
              {{ playbackRate }}x
            </button>
          </div>
        </div>
      </div>
      <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
    </template>

    <!-- 普通加密图片（原生 IM 无边距圆角大图呈现，不再堆砌技术文件名） -->
    <template v-else-if="message.contentType === 'image' && media">
      <div v-if="previewUrl" class="img-preview-wrap" data-testid="frameless-image-preview" @click="openNormalLightbox">
        <div class="img-thumb-frame">
          <img :src="previewUrl" :alt="media.name" class="img-thumb">
        </div>
      </div>
      <div v-else class="media-placeholder" data-testid="encrypted-image-placeholder">
        <button type="button" class="decrypt-photo-card" :disabled="loading" @click="handleLoadImage">
          <span class="decrypt-photo-icon">
            <ChatIcon name="image" :size="18" />
          </span>
          <span class="decrypt-photo-copy">
            <span class="decrypt-photo-title">
              {{ loading ? t('media.downloading', { pct: progress }) : t('media.viewImage', { size: formatFileSize(media.size) }) }}
            </span>
            <span class="decrypt-photo-sub">AES-256-GCM · E2EE</span>
          </span>
        </button>
        <el-progress v-if="loading" :percentage="progress" :stroke-width="4" :show-text="false" />
        <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
      </div>
      <div v-if="imageCaption" class="img-user-caption" data-testid="image-caption-text">
        <FormattedMessageText :text="imageCaption" />
        <span class="img-caption-meta-spacer" aria-hidden="true" />
      </div>
    </template>

    <!-- 加密通用文件 -->
    <template v-else-if="media">
      <div class="file-card">
        <div class="file-icon" aria-hidden="true">
          <ChatIcon name="file-text" :size="20" />
        </div>
        <div class="file-meta">
          <div class="file-name">{{ media.name }}</div>
          <div class="file-size">{{ t('media.encryptedFile', { size: formatFileSize(media.size) }) }}</div>
          <el-progress v-if="loading" :percentage="progress" :stroke-width="4" />
          <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
        </div>
        <el-button size="small" type="primary" plain :loading="loading" @click="handleDownloadFile">
          {{ t('media.decryptDownload') }}
        </el-button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import FormattedMessageText from '@/components/chat/FormattedMessageText.vue';
import {
  downloadEncryptedBlob,
  requestPresignDownload
} from '@/api/media';
import {
  decryptMediaBytes,
  formatAudioDuration,
  formatFileSize
} from '@/crypto/mediaCrypto';
import {
  getMediaObjectUrl,
  registerMediaObjectUrl
} from '@/utils/mediaUrlRegistry';
import { shimmerMediaIds, triggerMediaShimmer } from '@/utils/visualTrust';
import { extractApiErrorMessage } from '@/api/http';
import type { LocalMessage } from '@/types/message';
import { logger } from '@/utils/logger';

const props = defineProps<{
  message: LocalMessage;
}>();

const emit = defineEmits<{
  (e: 'open-lightbox', payload: { url: string; fileName: string; viewOnce: boolean; message: LocalMessage }): void;
}>();

const { t } = useI18n();
const media = computed(() => props.message.plaintextPayload.media);
const isShimmering = computed(() => shimmerMediaIds.has(props.message.id));
const previewUrl = ref<string>(
  props.message.isViewOnce ? '' : (getMediaObjectUrl(props.message.id) ?? '')
);
const loading = ref(false);
const progress = ref(0);
const errorMsg = ref('');

// Voice note player state
const PLAYBACK_RATES = [1, 1.5, 2] as const;
const WAVEFORM_BAR_COUNT = 18;
const audioPlaying = ref(false);
const audioCurrentSec = ref(0);
const audioDurationSec = ref<number>(props.message.plaintextPayload.media?.duration_sec ?? 0);
const playbackRate = ref<(typeof PLAYBACK_RATES)[number]>(1);
let audioEl: HTMLAudioElement | null = null;

const imageCaption = computed(() => (props.message.plaintextPayload.text || '').trim());

const waveformBars = computed<number[]>(() => {
  const seed = props.message.id || 'voice';
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < WAVEFORM_BAR_COUNT; i += 1) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const norm = (Math.abs(hash) % 100) / 100;
    // Slight bell-curve envelope for organic voice waveform silhouette
    const envelope = 0.65 + 0.35 * Math.sin(((i + 0.5) / WAVEFORM_BAR_COUNT) * Math.PI);
    bars.push(Math.round(28 + norm * 72 * envelope));
  }
  return bars;
});

function isBarPlayed(idx: number): boolean {
  if (audioProgressPct.value <= 0) return false;
  return ((idx + 0.5) / WAVEFORM_BAR_COUNT) * 100 <= audioProgressPct.value;
}

function cyclePlaybackRate(): void {
  const idx = PLAYBACK_RATES.indexOf(playbackRate.value);
  const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
  playbackRate.value = next;
  if (audioEl) {
    audioEl.playbackRate = next;
  }
}

const audioProgressPct = computed(() => {
  const total = audioDurationSec.value || media.value?.duration_sec || 0;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, (audioCurrentSec.value / total) * 100));
});

const voiceTimeText = computed(() => {
  const total = audioDurationSec.value || media.value?.duration_sec || 0;
  if (audioPlaying.value || audioCurrentSec.value > 0) {
    return `${formatAudioDuration(audioCurrentSec.value)} / ${formatAudioDuration(total)}`;
  }
  return formatAudioDuration(total);
});

async function fetchAndDecryptToBlob(): Promise<Blob> {
  if (!media.value) {
    throw new Error(t('media.keyMissing'));
  }
  const presign = await requestPresignDownload(media.value.object_key);
  const cipherBuf = await downloadEncryptedBlob(presign.download_url, (pct) => {
    progress.value = pct;
  });
  const plainBuf = await decryptMediaBytes(cipherBuf, {
    fileKeyB64: media.value.file_key_b64,
    ivB64: media.value.iv_b64,
    expectedSha256Hex: media.value.sha256
  });
  return new Blob([plainBuf], { type: media.value.mime || 'application/octet-stream' });
}

function attachAudioElement(url: string): HTMLAudioElement {
  if (audioEl) {
    return audioEl;
  }
  const el = new Audio(url);
  el.playbackRate = playbackRate.value;
  el.onloadedmetadata = () => {
    el.playbackRate = playbackRate.value;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      audioDurationSec.value = el.duration;
    }
  };
  el.ontimeupdate = () => {
    audioCurrentSec.value = el.currentTime;
  };
  el.onended = () => {
    audioPlaying.value = false;
    audioCurrentSec.value = 0;
  };
  el.onpause = () => {
    audioPlaying.value = false;
  };
  el.onplay = () => {
    audioPlaying.value = true;
  };
  audioEl = el;
  return el;
}

async function handleToggleVoice(): Promise<void> {
  if (loading.value || !media.value) return;

  if (audioEl && audioPlaying.value) {
    audioEl.pause();
    return;
  }

  errorMsg.value = '';
  try {
    let url = previewUrl.value || getMediaObjectUrl(props.message.id) || '';
    if (!url) {
      loading.value = true;
      progress.value = 0;
      const blob = await fetchAndDecryptToBlob();
      url = URL.createObjectURL(blob);
      registerMediaObjectUrl(props.message.id, url);
      previewUrl.value = url;
      triggerMediaShimmer(props.message.id);
    }
    const el = attachAudioElement(url);
    await el.play();
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('media.decryptAudioFailed'));
    logger.warn('media', 'decrypt_audio', '解密或播放加密语音条失败', { client_msg_id: props.message.id }, err);
  } finally {
    loading.value = false;
  }
}

function handleSeekAudio(event: MouseEvent): void {
  if (!audioEl) return;
  const total = audioDurationSec.value || media.value?.duration_sec || 0;
  if (total <= 0) return;
  const target = event.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  audioEl.currentTime = ratio * total;
  audioCurrentSec.value = audioEl.currentTime;
}

async function handleLoadImage(): Promise<void> {
  if (loading.value || !media.value) return;
  loading.value = true;
  progress.value = 0;
  errorMsg.value = '';
  try {
    const blob = await fetchAndDecryptToBlob();
    const url = URL.createObjectURL(blob);
    registerMediaObjectUrl(props.message.id, url);
    previewUrl.value = url;
    triggerMediaShimmer(props.message.id);
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('media.decryptImageFailed'));
    logger.warn('media', 'decrypt_image', '解密加密图片失败', { client_msg_id: props.message.id }, err);
  } finally {
    loading.value = false;
  }
}

function openNormalLightbox(): void {
  if (!previewUrl.value || !media.value) return;
  emit('open-lightbox', {
    url: previewUrl.value,
    fileName: media.value.name,
    viewOnce: false,
    message: props.message
  });
}

async function handleOpenViewOnce(): Promise<void> {
  if (loading.value || props.message.viewOnceConsumed || !media.value) return;
  loading.value = true;
  progress.value = 0;
  errorMsg.value = '';
  try {
    const blob = await fetchAndDecryptToBlob();
    // Ephemeral ObjectURL: never cached in previewUrl or long-term storage; revoked on lightbox close
    const ephemeralUrl = URL.createObjectURL(blob);
    emit('open-lightbox', {
      url: ephemeralUrl,
      fileName: media.value.name,
      viewOnce: true,
      message: props.message
    });
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('media.decryptViewOnceFailed'));
    logger.warn('media', 'decrypt_view_once', '单次查看图片解密失败', { client_msg_id: props.message.id }, err);
  } finally {
    loading.value = false;
  }
}

async function handleDownloadFile(): Promise<void> {
  if (loading.value || !media.value) return;
  loading.value = true;
  progress.value = 0;
  errorMsg.value = '';
  try {
    const blob = await fetchAndDecryptToBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = media.value.name || 'download.bin';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('media.decryptFileFailed'));
    logger.warn('media', 'decrypt_file', '解密加密文件失败', { client_msg_id: props.message.id }, err);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (!props.message.isViewOnce && (props.message.contentType === 'image' || props.message.contentType === 'audio')) {
    const cached = getMediaObjectUrl(props.message.id);
    if (cached) {
      previewUrl.value = cached;
    }
  }
});

onBeforeUnmount(() => {
  if (audioEl) {
    audioEl.pause();
    audioEl.src = '';
    audioEl = null;
  }
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.media-bubble {
  min-width: 0;
  max-width: 100%;
  position: relative;
  overflow: hidden;
  border-radius: @radius-sm;

  &.is-shimmering::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      115deg,
      transparent 15%,
      rgba(56, 189, 248, 0.24) 48%,
      rgba(16, 185, 129, 0.16) 54%,
      transparent 82%
    );
    transform: translateX(-110%);
    animation: media-crypto-shimmer 300ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
  }
}

@keyframes media-crypto-shimmer {
  from {
    transform: translateX(-110%);
  }
  to {
    transform: translateX(115%);
  }
}

.view-once-consumed {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: @text-muted;
  font-style: italic;
  padding: 4px 2px;
}

.view-once-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px dashed @burn-color;
  background-color: @burn-bg;
  color: @burn-color;
  font-size: 13px;
  font-weight: 500;
  padding: 8px 12px;
  border-radius: @radius-sm;
  cursor: pointer;
  transition: opacity 0.14s ease;

  &:hover:not(:disabled) {
    opacity: 0.86;
  }
}

.voice-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 210px;
  padding: 2px 0;
}

.voice-play-btn {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 50%;
  background-color: @accent-color;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color @dur-fast ease,
    transform @dur-fast @ease-spring,
    box-shadow @dur-fast ease,
    opacity @dur-fast ease;

  &:hover:not(:disabled) {
    background-color: @accent-hover;
  }

  &:active:not(:disabled) {
    transform: scale(0.94);
  }

  &.playing {
    box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.22);
    animation: voice-playing-ring 1.4s ease-in-out infinite;
  }

  &:disabled {
    opacity: 0.55;
    cursor: wait;
  }
}

@keyframes voice-playing-ring {
  0%,
  100% {
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.2);
  }
  50% {
    box-shadow: 0 0 0 6px rgba(59, 130, 246, 0.08);
  }
}

.voice-body {
  flex: 1;
  min-width: 146px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.voice-waveform {
  height: 26px;
  display: flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  padding: 2px 0;
}

.wave-bar {
  flex: 1;
  min-width: 3px;
  border-radius: 999px;
  background-color: rgba(139, 149, 165, 0.38);
  transition: background-color 0.14s ease, transform 0.14s ease;

  &.played {
    background-color: @accent-color;
  }
}

.voice-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: @text-secondary;
  font-variant-numeric: tabular-nums;
}

.voice-time {
  font-variant-numeric: tabular-nums;
}

.voice-speed-btn {
  border: 1px solid @border-color;
  background-color: @bg-subtle;
  color: @text-primary;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 1px 7px;
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;

  &:hover {
    border-color: @accent-color;
    color: @accent-color;
    background-color: @accent-soft;
  }
}

.img-user-caption {
  padding: 6px 10px 5px;
  font-size: 14px;
  line-height: 1.5;
  color: @text-primary;
  max-width: 300px;
}

.img-caption-meta-spacer {
  display: inline-block;
  width: 68px;
  height: 14px;
  vertical-align: bottom;
}

.img-preview-wrap {
  display: block;
  cursor: zoom-in;

  &:hover .img-thumb {
    transform: scale(1.018);
  }
}

.img-thumb-frame {
  position: relative;
  overflow: hidden;
  border-radius: 15px;
  max-width: 300px;
  background-color: @bg-subtle;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.06);
    pointer-events: none;
  }
}

.img-thumb {
  width: 100%;
  min-width: 140px;
  max-width: 300px;
  max-height: 310px;
  object-fit: cover;
  display: block;
  transition:
    transform 0.26s @ease-out-expo,
    opacity 0.22s ease;
}

.media-placeholder {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 3px;
}

.decrypt-photo-card {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 224px;
  border: 1px solid @border-color;
  background: @bg-subtle;
  color: @text-primary;
  padding: 11px 13px;
  border-radius: 13px;
  cursor: pointer;
  text-align: left;
  transition:
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    border-color: @accent-color;

    .decrypt-photo-icon {
      background-color: @accent-color;
      color: #ffffff;
    }
  }

  &:active:not(:disabled) {
    transform: scale(0.985);
  }

  &:disabled {
    opacity: 0.7;
    cursor: wait;
  }
}

.decrypt-photo-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background-color: @accent-soft;
  color: @accent-color;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color @dur-fast ease, color @dur-fast ease;
}

.decrypt-photo-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.decrypt-photo-title {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
}

.decrypt-photo-sub {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: @verified-color;
}

.file-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 240px;
}

.file-icon {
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

.file-meta {
  flex: 1;
  min-width: 0;
}

.file-name {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-size {
  font-size: 11px;
  color: @text-secondary;
  margin-top: 2px;
}

.media-error {
  margin: 4px 0 0;
  font-size: 11px;
  color: @danger-color;
}

@media (max-width: 767px) {
  .file-card {
    min-width: 0;
    width: min(260px, 100%);
  }

  .voice-card {
    min-width: 0;
    width: min(230px, 100%);
  }

  .voice-body {
    min-width: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .voice-play-btn.playing {
    animation: none;
  }
}
</style>
