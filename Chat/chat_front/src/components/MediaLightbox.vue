<template>
  <Transition name="lb-fade">
    <div
      v-if="visible && imageUrl"
      class="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      @click.self="handleClose"
      @contextmenu.prevent
      @wheel.prevent="handleWheelZoom"
    >
      <header class="lightbox-toolbar">
        <div class="toolbar-left">
          <span v-if="viewOnce" class="view-once-badge">
            <ChatIcon name="flame" :size="14" />
            <span>{{ t('media.viewOnceBanner') }}</span>
          </span>
          <span v-else class="file-title">
            <ChatIcon name="shield-verified" :size="15" class="lb-shield" />
            <span>{{ fileName }}</span>
          </span>
        </div>

        <div class="toolbar-right">
          <div class="zoom-group">
            <button type="button" class="lb-icon-btn" aria-label="Zoom out" @click="zoomOut">−</button>
            <button
              type="button"
              class="zoom-label-btn"
              data-testid="lightbox-zoom-label"
              :title="t('media.resetZoom')"
              @click="resetZoom"
            >
              {{ Math.round(scale * 100) }}%
            </button>
            <button type="button" class="lb-icon-btn" aria-label="Zoom in" @click="zoomIn">+</button>
          </div>
          <button
            v-if="!viewOnce"
            type="button"
            class="lb-pill-btn primary"
            @click="handleSave"
          >
            <ChatIcon name="download" :size="14" />
            <span>{{ t('media.saveLocal') }}</span>
          </button>
          <button
            type="button"
            class="lb-close-btn"
            :aria-label="t('common.close')"
            :title="t('common.close')"
            @click="handleClose"
          >
            <ChatIcon name="x" :size="18" />
          </button>
        </div>
      </header>

      <div class="lightbox-stage" @click.self="handleClose">
        <img
          :src="imageUrl"
          :alt="fileName"
          class="lightbox-img"
          :class="{ 'is-zoomed': scale > 1.05, 'is-panning': isPanning }"
          data-testid="lightbox-image"
          :style="{
            transform:
              panX === 0 && panY === 0
                ? `scale(${scale})`
                : `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`
          }"
          draggable="false"
          @dblclick="toggleDoubleClickZoom"
          @pointerdown="onImgPointerDown"
          @pointermove="onImgPointerMove"
          @pointerup="onImgPointerUp"
          @pointercancel="onImgPointerUp"
          @contextmenu.prevent
        >
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';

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
const panX = ref(0);
const panY = ref(0);
const isPanning = ref(false);
let panStartX = 0;
let panStartY = 0;
let panOriginX = 0;
let panOriginY = 0;
let activePointerId: number | null = null;

function clampPan(val: number, currentScale: number): number {
  const maxOffset = Math.max(0, (currentScale - 1) * 380);
  return Math.min(maxOffset, Math.max(-maxOffset, Math.round(val)));
}

function resetZoom(): void {
  scale.value = 1;
  panX.value = 0;
  panY.value = 0;
  isPanning.value = false;
}

function zoomIn(): void {
  scale.value = Math.min(3, Number((scale.value + 0.25).toFixed(2)));
}

function zoomOut(): void {
  const next = Math.max(0.5, Number((scale.value - 0.25).toFixed(2)));
  scale.value = next;
  if (next <= 1.05) {
    panX.value = 0;
    panY.value = 0;
  } else {
    panX.value = clampPan(panX.value, next);
    panY.value = clampPan(panY.value, next);
  }
}

function toggleDoubleClickZoom(): void {
  if (scale.value > 1.05) {
    resetZoom();
  } else {
    scale.value = 2;
  }
}

function onImgPointerDown(event: PointerEvent): void {
  if (scale.value <= 1.05 || event.button !== 0) return;
  event.preventDefault();
  activePointerId = event.pointerId;
  isPanning.value = true;
  panStartX = event.clientX;
  panStartY = event.clientY;
  panOriginX = panX.value;
  panOriginY = panY.value;
  const el = event.currentTarget as HTMLElement | null;
  el?.setPointerCapture?.(event.pointerId);
}

function onImgPointerMove(event: PointerEvent): void {
  if (!isPanning.value || (activePointerId !== null && event.pointerId !== activePointerId)) {
    return;
  }
  const dx = event.clientX - panStartX;
  const dy = event.clientY - panStartY;
  panX.value = clampPan(panOriginX + dx, scale.value);
  panY.value = clampPan(panOriginY + dy, scale.value);
}

function onImgPointerUp(event: PointerEvent): void {
  if (!isPanning.value) return;
  if (activePointerId !== null && event.pointerId === activePointerId) {
    const el = event.currentTarget as HTMLElement | null;
    el?.releasePointerCapture?.(event.pointerId);
  }
  activePointerId = null;
  isPanning.value = false;
}

function handleWheelZoom(event: WheelEvent): void {
  if (event.deltaY < 0) {
    zoomIn();
  } else if (event.deltaY > 0) {
    zoomOut();
  }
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
  if (!props.visible) return;
  if (event.key === 'Escape') {
    handleClose();
  } else if (event.key === '+' || event.key === '=') {
    event.preventDefault();
    zoomIn();
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault();
    zoomOut();
  } else if (event.key === '0') {
    event.preventDefault();
    resetZoom();
  }
}

watch(
  () => props.visible,
  (val) => {
    if (val) {
      resetZoom();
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
@import '@/styles/variables.less';

.lb-fade-enter-active {
  transition: opacity @dur-base @ease-out-expo;

  .lightbox-stage {
    transition:
      opacity @dur-base @ease-out-expo,
      transform @dur-base @ease-out-expo;
  }
}

.lb-fade-leave-active {
  transition: opacity @dur-fast ease;

  .lightbox-stage {
    transition:
      opacity @dur-fast ease,
      transform @dur-fast ease;
  }
}

.lb-fade-enter-from,
.lb-fade-leave-to {
  opacity: 0;

  .lightbox-stage {
    opacity: 0;
    transform: scale(0.94);
  }
}

.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3200;
  background-color: rgba(8, 13, 24, 0.88);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  display: flex;
  flex-direction: column;
  user-select: none;
}

.lightbox-toolbar {
  min-height: calc(64px + env(safe-area-inset-top));
  padding: env(safe-area-inset-top) max(20px, env(safe-area-inset-right)) 0
    max(20px, env(safe-area-inset-left));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: linear-gradient(180deg, rgba(8, 13, 24, 0.72) 0%, transparent 100%);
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
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.18);
  border: 1px solid rgba(253, 230, 138, 0.3);
  font-size: 12.5px;
  font-weight: 600;
  color: #fde68a;
}

.file-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
  color: #f1f5f9;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

.lb-shield {
  color: @verified-color;
  flex-shrink: 0;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.zoom-group {
  display: inline-flex;
  align-items: center;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  padding: 2px;
}

.lb-icon-btn {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: #f8fafc;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.14s ease;

  &:hover {
    background: rgba(255, 255, 255, 0.16);
  }
}

.zoom-label-btn {
  border: none;
  background: transparent;
  color: #e2e8f0;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  min-width: 46px;
  padding: 0 4px;
  cursor: pointer;

  &:hover {
    color: #ffffff;
  }
}

.lb-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  border: none;
  font-size: 12.5px;
  font-weight: 600;
  color: #ffffff;
  cursor: pointer;
  transition: transform 0.14s @ease-spring, filter 0.14s ease;

  &.primary {
    background: linear-gradient(135deg, #2b82e6 0%, #1d6fd1 100%);
    box-shadow: 0 4px 14px rgba(43, 130, 230, 0.35);
  }

  &:hover {
    filter: brightness(1.08);
  }

  &:active {
    transform: scale(0.96);
  }
}

.lb-close-btn {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, transform 0.14s @ease-spring;

  &:hover {
    background: rgba(239, 68, 68, 0.85);
    border-color: transparent;
    transform: scale(1.06);
  }
}

.lightbox-stage {
  flex: 1;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px 28px 32px;
}

.lightbox-img {
  max-width: 90vw;
  max-height: 82vh;
  object-fit: contain;
  cursor: zoom-in;
  touch-action: none;
  transition: transform 0.18s @ease-spring;
  border-radius: 14px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);

  &.is-zoomed {
    cursor: grab;
  }

  &.is-panning {
    cursor: grabbing;
    transition: none;
  }
}

@media (max-width: 640px) {
  .lightbox-toolbar {
    height: 56px;
    padding: 0 12px;
    gap: 8px;
  }

  .file-title {
    max-width: 140px;
    font-size: 12.5px;
  }

  .zoom-group {
    display: none;
  }

  .lb-pill-btn {
    padding: 0 10px;

    span {
      display: none;
    }
  }
}
</style>
