<template>
  <div class="media-bubble">
    <!-- 单次查看图片 -->
    <template v-if="message.isViewOnce">
      <div v-if="message.viewOnceConsumed || !media" class="view-once-consumed">
        {{ t('media.viewOnceConsumed') }}
      </div>
      <div v-else class="view-once-ready">
        <button
          type="button"
          class="view-once-btn"
          :disabled="loading"
          @click="handleOpenViewOnce"
        >
          👁️ {{ loading ? t('media.decrypting', { pct: progress }) : t('media.viewOnceReady') }}
        </button>
        <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
      </div>
    </template>

    <!-- 普通加密图片 -->
    <template v-else-if="message.contentType === 'image' && media">
      <div v-if="previewUrl" class="img-preview-wrap" @click="openNormalLightbox">
        <img :src="previewUrl" :alt="media.name" class="img-thumb">
        <span class="img-caption">{{ media.name }} · {{ formatFileSize(media.size) }}</span>
      </div>
      <div v-else class="media-placeholder">
        <button type="button" class="decrypt-btn" :disabled="loading" @click="handleLoadImage">
          🖼️ {{ loading ? t('media.downloading', { pct: progress }) : t('media.viewImage', { size: formatFileSize(media.size) }) }}
        </button>
        <el-progress v-if="loading" :percentage="progress" :stroke-width="4" :show-text="false" />
        <p v-if="errorMsg" class="media-error">{{ errorMsg }}</p>
      </div>
    </template>

    <!-- 加密通用文件 -->
    <template v-else-if="media">
      <div class="file-card">
        <div class="file-icon" aria-hidden="true">📄</div>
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
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  downloadEncryptedBlob,
  requestPresignDownload
} from '@/api/media';
import {
  decryptMediaBytes,
  formatFileSize
} from '@/crypto/mediaCrypto';
import {
  getMediaObjectUrl,
  registerMediaObjectUrl
} from '@/utils/mediaUrlRegistry';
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
const previewUrl = ref<string>(
  props.message.isViewOnce ? '' : (getMediaObjectUrl(props.message.id) ?? '')
);
const loading = ref(false);
const progress = ref(0);
const errorMsg = ref('');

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
  if (!props.message.isViewOnce && props.message.contentType === 'image') {
    const cached = getMediaObjectUrl(props.message.id);
    if (cached) {
      previewUrl.value = cached;
    }
  }
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.media-bubble {
  min-width: 190px;
}

.view-once-consumed {
  font-size: 13px;
  color: @text-muted;
  font-style: italic;
  padding: 4px 2px;
}

.view-once-btn {
  border: 1px dashed #d97706;
  background-color: #fffbeb;
  color: #b45309;
  font-size: 13px;
  font-weight: 500;
  padding: 8px 12px;
  border-radius: @radius-sm;
  cursor: pointer;

  &:hover:not(:disabled) {
    background-color: #fef3c7;
  }
}

.img-preview-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: zoom-in;
}

.img-thumb {
  max-width: 260px;
  max-height: 240px;
  border-radius: @radius-sm;
  object-fit: cover;
  display: block;
}

.img-caption {
  font-size: 11px;
  color: @text-secondary;
}

.media-placeholder {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.decrypt-btn {
  border: 1px solid @border-color;
  background-color: @bg-subtle;
  color: @text-primary;
  font-size: 13px;
  padding: 8px 12px;
  border-radius: @radius-sm;
  cursor: pointer;
  text-align: left;

  &:hover:not(:disabled) {
    background-color: #e5e7eb;
  }
}

.file-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 240px;
}

.file-icon {
  font-size: 24px;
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
</style>
