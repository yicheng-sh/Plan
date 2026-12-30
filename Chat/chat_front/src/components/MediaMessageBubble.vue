<template>
  <div class="media-bubble" :class="{ 'is-shimmering': isShimmering }">
    <!-- 单次查看图片（静奢私密胶囊，告别粗糙虚线框） -->
    <template v-if="message.isViewOnce">
      <div v-if="message.viewOnceConsumed || !media" class="view-once-consumed">
        <span class="vo-consumed-dot">
          <ChatIcon name="flame" :size="12" />
        </span>
        <span>{{ t('media.viewOnceConsumed') }}</span>
      </div>
      <div v-else class="view-once-ready">
        <button
          type="button"
          class="view-once-btn"
          :disabled="loading"
          @click="handleOpenViewOnce"
        >
          <span class="view-once-emblem" aria-hidden="true">
            <ChatIcon name="eye" :size="15" />
          </span>
          <span class="view-once-copy">
            <span class="view-once-title">
              {{ loading ? t('media.decrypting', { pct: progress }) : t('media.viewOnceReady') }}
            </span>
          </span>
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
            ref="waveformElRef"
            class="voice-waveform"
            :class="{ 'is-scrubbing': isScrubbingWaveform }"
            data-testid="voice-waveform-slider"
            role="slider"
            tabindex="0"
            :aria-label="t('media.voiceLabel')"
            :aria-valuenow="Math.round(audioProgressPct)"
            aria-valuemin="0"
            aria-valuemax="100"
            @click="handleSeekAudio"
            @pointerdown="onWaveformPointerDown"
            @pointermove="onWaveformPointerMove"
            @pointerup="onWaveformPointerUp"
            @pointercancel="onWaveformPointerUp"
            @keydown="handleVoiceWaveformKeydown"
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

    <!-- 加密短视频（首帧封面 + 时长胶囊 + 原地解密播放 + 编码不支持回退保存） -->
    <template v-else-if="message.contentType === 'video' && media">
      <div v-if="previewUrl && !videoCodecUnsupported" class="video-player-frame" data-testid="inline-video-wrap">
        <video
          ref="inlineVideoRef"
          :src="previewUrl"
          :poster="media.thumb_b64 || undefined"
          controls
          playsinline
          webkit-playsinline="true"
          autoplay
          class="inline-video-player"
          data-testid="inline-video-player"
          @play="handleInlineVideoPlay"
          @pause="handleInlineVideoPause"
          @ended="handleInlineVideoPause"
          @error="handleVideoCodecError"
        />
      </div>
      <div v-else-if="previewUrl && videoCodecUnsupported" class="video-codec-fallback" data-testid="video-codec-fallback">
        <p class="fallback-desc">{{ t('media.videoCodecFallback') }}</p>
        <button
          type="button"
          class="video-fallback-save-btn"
          data-testid="video-save-fallback-btn"
          @click="handleSaveDecryptedVideo"
        >
          <ChatIcon name="download" :size="14" />
          <span>{{ t('media.videoSaveLocalBtn') }}</span>
        </button>
      </div>
      <div v-else class="video-poster-wrap">
        <button
          type="button"
          class="video-poster-card"
          data-testid="video-message-card"
          :disabled="loading"
          :aria-label="t('media.viewVideo', { size: formatFileSize(media.size) })"
          @click="handlePlayEncryptedVideo"
        >
          <img
            v-if="media.thumb_b64"
            :src="media.thumb_b64"
            :alt="media.name"
            loading="lazy"
            decoding="async"
            class="video-poster-img"
          >
          <div v-else class="video-poster-gradient" aria-hidden="true" />
          <span class="video-top-pill">
            <ChatIcon name="video" :size="12" />
            <span>{{ media.duration_sec ? formatAudioDuration(media.duration_sec) : fileExtBadge }}</span>
          </span>
          <span class="video-center-play" aria-hidden="true">
            <span v-if="loading" class="file-dl-spinner light" />
            <ChatIcon v-else name="play" :size="18" />
          </span>
          <span class="video-bottom-size">
            {{ loading ? t('media.downloading', { pct: progress }) : formatFileSize(media.size) }}
          </span>
        </button>
        <el-progress v-if="loading" :percentage="progress" :stroke-width="4" :show-text="false" />
        <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
      </div>
      <div v-if="imageCaption" class="img-user-caption" data-testid="video-caption-text">
        <FormattedMessageText :text="imageCaption" />
        <span class="img-caption-meta-spacer" aria-hidden="true" />
      </div>
    </template>

    <!-- 普通加密图片（原生 IM 无边距圆角大图呈现，不再堆砌技术文件名） -->
    <template v-else-if="message.contentType === 'image' && media">
      <div v-if="previewUrl" class="img-preview-wrap" data-testid="frameless-image-preview" @click="openNormalLightbox">
        <div class="img-thumb-frame">
          <img :src="previewUrl" :alt="media.name" loading="lazy" decoding="async" class="img-thumb">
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

    <!-- 加密通用文件（Telegram 风格一体式文档卡片，无生硬文字按钮） -->
    <template v-else-if="media">
      <div
        class="file-card"
        role="button"
        tabindex="0"
        data-testid="encrypted-file-card"
        :aria-label="`${media.name} - ${t('media.decryptDownload')}`"
        @click="handleDownloadFile"
        @keydown.enter.prevent="handleDownloadFile"
      >
        <div class="file-icon" aria-hidden="true">
          <ChatIcon name="file-text" :size="18" class="file-glyph" />
          <span class="file-ext-tag">{{ fileExtBadge }}</span>
        </div>
        <div class="file-meta">
          <div class="file-name">{{ media.name }}</div>
          <div class="file-size">{{ t('media.encryptedFile', { size: formatFileSize(media.size) }) }}</div>
          <el-progress v-if="loading" :percentage="progress" :stroke-width="4" :show-text="false" />
          <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
        </div>
        <button
          type="button"
          class="file-dl-circle"
          :class="{ 'is-loading': loading }"
          data-testid="file-download-btn"
          :disabled="loading"
          :title="t('media.decryptDownload')"
          :aria-label="t('media.decryptDownload')"
          @click.stop="handleDownloadFile"
        >
          <span v-if="loading" class="file-dl-spinner" aria-hidden="true" />
          <ChatIcon v-else name="download" :size="16" />
        </button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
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
  claimActiveMediaPlayback,
  getMediaObjectUrl,
  registerMediaObjectUrl,
  releaseActiveMediaPlayback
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
const videoCodecUnsupported = ref(false);
const inlineVideoRef = ref<HTMLVideoElement | null>(null);
const waveformElRef = ref<HTMLElement | null>(null);
const isScrubbingWaveform = ref(false);
let activeScrubPointerId: number | null = null;

watch(
  () => (props.message.isViewOnce ? '' : (getMediaObjectUrl(props.message.id) ?? '')),
  (cachedUrl) => {
    if (previewUrl.value !== cachedUrl) {
      previewUrl.value = cachedUrl;
      if (!cachedUrl && audioEl) {
        audioEl.pause();
        audioEl.src = '';
        audioEl = null;
        audioPlaying.value = false;
        audioCurrentSec.value = 0;
      }
    }
  },
  { immediate: true }
);

// Voice note player state
const PLAYBACK_RATES = [1, 1.5, 2] as const;
const WAVEFORM_BAR_COUNT = 18;
const audioPlaying = ref(false);
const audioCurrentSec = ref(0);
const audioDurationSec = ref<number>(props.message.plaintextPayload.media?.duration_sec ?? 0);
const playbackRate = ref<(typeof PLAYBACK_RATES)[number]>(1);
let audioEl: HTMLAudioElement | null = null;

const imageCaption = computed(() => (props.message.plaintextPayload.text || '').trim());

const fileExtBadge = computed(() => {
  const name = media.value?.name || '';
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === name.length - 1) return 'ENC';
  const ext = name.slice(dotIdx + 1).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return ext ? ext.slice(0, 4) : 'ENC';
});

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
    releaseActiveMediaPlayback(props.message.id);
  };
  el.onpause = () => {
    audioPlaying.value = false;
    releaseActiveMediaPlayback(props.message.id);
  };
  el.onplay = () => {
    audioPlaying.value = true;
    claimActiveMediaPlayback(props.message.id, () => {
      el.pause();
    });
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
    claimActiveMediaPlayback(props.message.id, () => {
      el.pause();
    });
    await el.play();
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('media.decryptAudioFailed'));
    logger.warn('media', 'decrypt_audio', '解密或播放加密语音条失败', { client_msg_id: props.message.id }, err);
  } finally {
    loading.value = false;
  }
}

async function handlePlayEncryptedVideo(): Promise<void> {
  if (loading.value || !media.value) return;
  errorMsg.value = '';
  videoCodecUnsupported.value = false;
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
    } else {
      previewUrl.value = url;
    }
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('media.decryptVideoFailed'));
    logger.warn('media', 'decrypt_video', '下载或解密加密短视频失败', { client_msg_id: props.message.id }, err);
  } finally {
    loading.value = false;
  }
}

function handleInlineVideoPlay(): void {
  claimActiveMediaPlayback(props.message.id, () => {
    inlineVideoRef.value?.pause();
  });
}

function handleInlineVideoPause(): void {
  releaseActiveMediaPlayback(props.message.id);
}

function handleVideoCodecError(): void {
  videoCodecUnsupported.value = true;
  releaseActiveMediaPlayback(props.message.id);
  logger.warn('media', 'video_codec_fallback', '当前浏览器不支持直接解码该视频格式，已切换为本地保存回退', {
    client_msg_id: props.message.id,
    mime: media.value?.mime
  });
}

function handleSaveDecryptedVideo(): void {
  if (!previewUrl.value || !media.value) return;
  const a = document.createElement('a');
  a.href = previewUrl.value;
  a.download = media.value.name || 'encrypted-video.mp4';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function seekAudioToRatio(ratio: number): void {
  const total = audioDurationSec.value || media.value?.duration_sec || 0;
  if (total <= 0) return;
  const clampedRatio = Math.min(1, Math.max(0, ratio));
  const nextTime = clampedRatio * total;
  if (!audioEl) {
    const cached = previewUrl.value || getMediaObjectUrl(props.message.id);
    if (cached) {
      attachAudioElement(cached);
    }
  }
  if (audioEl) {
    audioEl.currentTime = nextTime;
  }
  audioCurrentSec.value = nextTime;
}

function seekAudioByClientX(target: HTMLElement, clientX: number): void {
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0) return;
  seekAudioToRatio((clientX - rect.left) / rect.width);
}

function handleSeekAudio(event: MouseEvent): void {
  seekAudioByClientX(event.currentTarget as HTMLElement, event.clientX);
}

function onWaveformPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const el = event.currentTarget as HTMLElement;
  activeScrubPointerId = event.pointerId;
  isScrubbingWaveform.value = true;
  el.setPointerCapture?.(event.pointerId);
  seekAudioByClientX(el, event.clientX);
}

function onWaveformPointerMove(event: PointerEvent): void {
  if (!isScrubbingWaveform.value || event.pointerId !== activeScrubPointerId) return;
  seekAudioByClientX(event.currentTarget as HTMLElement, event.clientX);
}

function onWaveformPointerUp(event: PointerEvent): void {
  if (event.pointerId !== activeScrubPointerId) return;
  const el = event.currentTarget as HTMLElement;
  if (el.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
  activeScrubPointerId = null;
  isScrubbingWaveform.value = false;
}

function handleVoiceWaveformKeydown(event: KeyboardEvent): void {
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    void handleToggleVoice();
    return;
  }
  const total = audioDurationSec.value || media.value?.duration_sec || 0;
  if (total <= 0) return;
  const stepSec = Math.max(1, Math.min(5, total * 0.1));
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    event.preventDefault();
    seekAudioToRatio((audioCurrentSec.value + stepSec) / total);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    event.preventDefault();
    seekAudioToRatio((audioCurrentSec.value - stepSec) / total);
  } else if (event.key === 'Home') {
    event.preventDefault();
    seekAudioToRatio(0);
  } else if (event.key === 'End') {
    event.preventDefault();
    seekAudioToRatio(1);
  }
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

onBeforeUnmount(() => {
  releaseActiveMediaPlayback(props.message.id);
  if (inlineVideoRef.value) {
    inlineVideoRef.value.pause();
  }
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
  gap: 7px;
  font-size: 12.5px;
  color: @text-muted;
  padding: 4px 10px 4px 5px;
  border-radius: 999px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
}

.vo-consumed-dot {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background-color: @bg-hover;
  color: @text-muted;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.view-once-btn {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  border: 1px solid rgba(245, 158, 11, 0.28);
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.14) 0%, rgba(234, 88, 12, 0.06) 100%);
  color: @burn-color;
  font-size: 13px;
  font-weight: 600;
  padding: 7px 13px 7px 8px;
  border-radius: 14px;
  cursor: pointer;
  transition:
    transform @dur-fast @ease-spring,
    background-color @dur-fast ease,
    border-color @dur-fast ease;

  &:hover:not(:disabled) {
    border-color: @burn-color;
    transform: translateY(-1px);
  }

  &:active:not(:disabled) {
    transform: scale(0.98);
  }

  &:disabled {
    opacity: 0.65;
    cursor: wait;
  }
}

.view-once-emblem {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: linear-gradient(135deg, #f59e0b 0%, #ea580c 100%);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 3px 10px rgba(234, 88, 12, 0.28);
}

.view-once-copy {
  display: flex;
  flex-direction: column;
  text-align: left;
}

.view-once-title {
  line-height: 1.3;
}

.voice-card {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 224px;
  padding: 1px 0;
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
  min-width: 152px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.voice-waveform {
  height: 24px;
  display: flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  padding: 2px 3px;
  border-radius: 6px;
  touch-action: none;
  transition: background-color @dur-fast ease;

  &:hover,
  &.is-scrubbing {
    background-color: rgba(59, 130, 246, 0.08);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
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
  justify-content: flex-start;
  gap: 7px;
  padding-right: 68px;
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

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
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
  contain: layout paint;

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
  padding: 1px 0;
}

.decrypt-photo-card {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 214px;
  border: none;
  background: transparent;
  color: @text-primary;
  padding: 3px 2px 2px;
  border-radius: 12px;
  cursor: pointer;
  text-align: left;
  transition:
    opacity @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    .decrypt-photo-icon {
      background: @accent-color;
      color: #ffffff;
      border-color: transparent;
      transform: translateY(-1px);
    }
  }

  &:active:not(:disabled) {
    transform: scale(0.985);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 3px;
  }

  &:disabled {
    opacity: 0.7;
    cursor: wait;
  }
}

.decrypt-photo-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: linear-gradient(145deg, @accent-soft 0%, rgba(59, 130, 246, 0.08) 100%);
  border: 1px solid rgba(59, 130, 246, 0.18);
  color: @accent-color;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition:
    background @dur-fast ease,
    color @dur-fast ease,
    border-color @dur-fast ease,
    transform @dur-fast @ease-spring;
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
  gap: 11px;
  min-width: 244px;
  max-width: 320px;
  padding: 3px 2px 2px;
  border-radius: 12px;
  cursor: pointer;
  transition: opacity @dur-fast ease;

  &:hover {
    .file-dl-circle:not(:disabled) {
      background-color: @accent-color;
      color: #ffffff;
      border-color: transparent;
      transform: translateY(-1px);
    }
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 3px;
  }
}

.file-icon {
  position: relative;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: linear-gradient(145deg, @accent-soft 0%, rgba(59, 130, 246, 0.08) 100%);
  border: 1px solid rgba(59, 130, 246, 0.18);
  color: @accent-color;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  flex-shrink: 0;
}

.file-glyph {
  margin-top: -1px;
}

.file-ext-tag {
  font-size: 8.5px;
  font-weight: 800;
  letter-spacing: 0.04em;
  line-height: 1;
  opacity: 0.9;
}

.file-dl-circle {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @accent-color;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    border-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    cursor: wait;
  }
}

.file-dl-spinner {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  border: 2px solid @accent-soft;
  border-top-color: @accent-color;
  animation: file-spin 0.7s linear infinite;

  &.light {
    width: 18px;
    height: 18px;
    border-color: rgba(255, 255, 255, 0.28);
    border-top-color: #ffffff;
  }
}

.video-poster-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.video-poster-card {
  position: relative;
  width: 268px;
  max-width: 100%;
  height: 168px;
  padding: 0;
  border: none;
  border-radius: 14px;
  overflow: hidden;
  background-color: #0f172a;
  cursor: pointer;
  display: block;
  contain: layout paint;

  &:hover:not(:disabled) {
    .video-poster-img {
      transform: scale(1.03);
    }

    .video-center-play {
      transform: translate(-50%, -50%) scale(1.08);
      background: rgba(15, 23, 42, 0.72);
    }
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    cursor: wait;
  }
}

.video-poster-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform @dur-base @ease-out-expo;
}

.video-poster-gradient {
  width: 100%;
  height: 100%;
  background: radial-gradient(circle at 30% 25%, #1e3a8a 0%, #0f172a 72%);
}

.video-top-pill {
  position: absolute;
  top: 8px;
  left: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(10, 15, 28, 0.62);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.video-center-play {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.58);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.24);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
  transition:
    transform @dur-fast @ease-spring,
    background @dur-fast ease;
}

.video-bottom-size {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(10, 15, 28, 0.56);
  color: rgba(255, 255, 255, 0.92);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.video-player-frame {
  border-radius: 14px;
  overflow: hidden;
  background-color: #000000;
  max-width: 320px;
}

.inline-video-player {
  display: block;
  width: 100%;
  max-width: 320px;
  max-height: 320px;
  background-color: #000000;
}

.video-codec-fallback {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px 4px;
  max-width: 280px;
}

.fallback-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: @text-secondary;
}

.video-fallback-save-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: none;
  background-color: @accent-color;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color @dur-fast ease, transform @dur-fast @ease-spring;

  &:hover {
    background-color: @accent-hover;
  }

  &:active {
    transform: scale(0.97);
  }
}

@keyframes file-spin {
  to {
    transform: rotate(360deg);
  }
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
