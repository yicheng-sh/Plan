<template>
  <span
    class="user-avatar"
    :style="rootStyle"
    :class="{ 'is-saved': saved }"
  >
    <span class="avatar-surface" :style="surfaceStyle">
      <ChatIcon v-if="saved" name="bookmark" :size="Math.max(14, Math.round(size * 0.45))" :stroke-width="2" />
      <template v-else>
        <img
          v-if="resolvedSrc && !imgFailed"
          ref="imgRef"
          :src="resolvedSrc"
          :alt="name || 'avatar'"
          class="avatar-img"
          :class="{ 'is-loaded': imgLoaded }"
          @load="imgLoaded = true"
          @error="handleImgError"
        >
        <span v-if="!resolvedSrc || imgFailed || !imgLoaded" class="avatar-initial">
          {{ initial }}
        </span>
      </template>
    </span>

    <span
      v-if="online && !saved"
      class="avatar-online-dot"
      aria-hidden="true"
    />
    <span
      v-if="verified && !saved"
      class="avatar-verified-badge"
      :class="{ 'is-coexisting': online }"
      aria-hidden="true"
    >
      <ChatIcon name="shield-verified" :size="Math.max(12, Math.round(size * 0.34))" />
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import ChatIcon from '@/components/ChatIcon.vue';
import {
  getAvatarGradient,
  getAvatarInitial,
  resolveAvatarUrl,
  SAVED_AVATAR_GRADIENT
} from '@/utils/avatar';

const props = withDefaults(
  defineProps<{
    src?: string | null;
    name?: string;
    seed?: string | number;
    size?: number;
    online?: boolean;
    verified?: boolean;
    saved?: boolean;
  }>(),
  {
    src: '',
    name: '',
    seed: undefined,
    size: 40,
    online: false,
    verified: false,
    saved: false
  }
);

const imgRef = ref<HTMLImageElement | null>(null);
const imgLoaded = ref(false);
const imgFailed = ref(false);

function syncCachedImageState(): void {
  const el = imgRef.value;
  if (el && el.complete && el.naturalWidth > 0) {
    imgLoaded.value = true;
  }
}

const resolvedSrc = computed(() => (props.saved ? '' : resolveAvatarUrl(props.src)));
const initial = computed(() => getAvatarInitial(props.name));

const rootStyle = computed(() => ({
  width: `${props.size}px`,
  height: `${props.size}px`,
  fontSize: `${Math.max(12, Math.round(props.size * 0.38))}px`
}));

const surfaceStyle = computed(() => ({
  background: props.saved
    ? SAVED_AVATAR_GRADIENT
    : getAvatarGradient(props.seed ?? props.name ?? '?')
}));

watch(resolvedSrc, () => {
  imgLoaded.value = false;
  imgFailed.value = false;
  void nextTick(syncCachedImageState);
});

onMounted(() => {
  syncCachedImageState();
});

function handleImgError(): void {
  imgFailed.value = true;
  imgLoaded.value = false;
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.user-avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 50%;
  user-select: none;
}

.avatar-surface {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-weight: 600;
  letter-spacing: -0.01em;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18);
}

.avatar-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 0.22s ease;

  &.is-loaded {
    opacity: 1;
  }
}

.avatar-initial {
  line-height: 1;
}

.avatar-online-dot {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 28%;
  height: 28%;
  min-width: 9px;
  min-height: 9px;
  max-width: 12px;
  max-height: 12px;
  border-radius: 50%;
  background-color: @verified-color;
  box-shadow: 0 0 0 2px @bg-surface, 0 0 6px rgba(16, 185, 129, 0.36);
}

.avatar-verified-badge {
  position: absolute;
  right: -2px;
  bottom: -2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background-color: @bg-surface;
  color: @verified-color;
  padding: 1.5px;
  box-shadow: 0 0 0 1.5px @bg-surface, 0 1px 4px rgba(15, 23, 42, 0.22);

  &.is-coexisting {
    right: auto;
    left: -2px;
  }
}
</style>
