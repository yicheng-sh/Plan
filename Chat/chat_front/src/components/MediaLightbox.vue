<template>
  <div
    v-if="visible && imageUrl"
    class="lightbox-backdrop"
    role="dialog"
    aria-modal="true"
    @click.self="handleClose"
    @contextmenu.prevent
  >
    <header class="lightbox-toolbar">
      <div class="toolbar-left">
        <span v-if="viewOnce" class="view-once-badge">{{ t('media.viewOnceBanner') }}</span>
        <span v-else class="file-title">{{ fileName }}</span>
      </div>

      <div class="toolbar-right">
        <button type="button" class="tool-btn" @click="zoomOut">－</button>
        <span class="zoom-label">{{ Math.round(scale * 100) }}%</span>
        <button type="button" class="tool-btn" @click="zoomIn">＋</button>
        <button type="button" class="tool-btn" @click="scale = 1">{{ t('media.resetZoom') }}</button>
        <button v-if="!viewOnce" type="button" class="tool-btn primary" @click="handleSave">
          {{ t('media.saveLocal') }}
        </button>
        <button type="button" class="tool-btn close" @click="handleClose">{{ t('common.close') }} ✕</button>
      </div>
    </header>

    <div class="lightbox-stage" @click.self="handleClose">
      <img
        :src="imageUrl"
        :alt="fileName"
        class="lightbox-img"
        :style="{ transform: `scale(${scale})` }"
        draggable="false"
        @contextmenu.prevent
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

const props = defineProps<{
  visible: boolean;
  imageUrl: string;
  fileName: string;
  viewOnce: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const { t } = useI18n();
const scale = ref(1);

function zoomIn(): void {
  scale.value = Math.min(3, Number((scale.value + 0.25).toFixed(2)));
}

function zoomOut(): void {
  scale.value = Math.max(0.5, Number((scale.value - 0.25).toFixed(2)));
}

function handleSave(): void {
  if (props.viewOnce || !props.imageUrl) return;
  const a = document.createElement('a');
  a.href = props.imageUrl;
  a.download = props.fileName || 'image.png';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function handleClose(): void {
  emit('close');
}

function handleKeydown(event: KeyboardEvent): void {
  if (props.visible && event.key === 'Escape') {
    handleClose();
  }
}

watch(
  () => props.visible,
  (val) => {
    if (val) {
      scale.value = 1;
    }
  }
);

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<style scoped lang="less">
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3200;
  background-color: rgba(15, 23, 42, 0.92);
  display: flex;
  flex-direction: column;
  user-select: none;
}

.lightbox-toolbar {
  height: 54px;
  padding: 0 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background-color: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
  flex-shrink: 0;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.view-once-badge {
  font-size: 13px;
  font-weight: 600;
  color: #fde68a;
}

.file-title {
  font-size: 13px;
  color: #e2e8f0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 300px;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.zoom-label {
  font-size: 12px;
  color: #cbd5e1;
  min-width: 44px;
  text-align: center;
}

.tool-btn {
  border: 1px solid rgba(255, 255, 255, 0.2);
  background-color: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  font-size: 12px;
  padding: 5px 10px;
  border-radius: 6px;
  cursor: pointer;

  &:hover {
    background-color: rgba(255, 255, 255, 0.18);
  }

  &.primary {
    background-color: #2563eb;
    border-color: #2563eb;
  }

  &.close {
    background-color: #dc2626;
    border-color: #dc2626;
  }
}

.lightbox-stage {
  flex: 1;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.lightbox-img {
  max-width: 90vw;
  max-height: 82vh;
  object-fit: contain;
  transition: transform 0.15s ease;
  border-radius: 6px;
}
</style>
