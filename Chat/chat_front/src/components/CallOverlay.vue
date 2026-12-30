<template>
  <div v-if="session.state !== 'idle'" class="call-layer" data-testid="call-overlay">
    <!-- Hidden remote audio sink so voice calls always play cleanly even in minimized PiP -->
    <audio ref="remoteAudioRef" autoplay playsinline webkit-playsinline="true" class="sr-audio" />

    <!-- 1. 来电毛玻璃悬浮卡片 -->
    <Transition name="call-card-slide">
      <div
        v-if="session.state === 'incoming'"
        class="incoming-card"
        role="dialog"
        aria-modal="true"
        data-testid="incoming-call-card"
      >
        <div class="incoming-top">
          <span class="e2ee-pill">
            <ChatIcon name="shield-verified" :size="13" class="e2ee-shield-icon" />
            <span>{{ t('call.e2eeShortBadge') }}</span>
          </span>
        </div>

        <div class="incoming-peer">
          <div class="avatar-halo">
            <UserAvatar
              :src="session.peerAvatar"
              :name="session.peerName"
              :seed="session.peerId ?? 0"
              :size="62"
            />
          </div>
          <div class="incoming-meta">
            <div class="incoming-name">{{ session.peerName }}</div>
            <div class="incoming-kind">
              <ChatIcon :name="session.mediaKind === 'video' ? 'video' : 'phone'" :size="14" />
              <span>
                {{ session.mediaKind === 'video' ? t('call.incomingVideo') : t('call.incomingAudio') }}
              </span>
            </div>
          </div>
        </div>

        <div class="incoming-actions">
          <button
            type="button"
            class="call-action-pill decline"
            data-testid="decline-call-btn"
            @click="call.declineIncomingCall"
          >
            <ChatIcon name="phone-off" :size="18" />
            <span>{{ t('call.declineBtn') }}</span>
          </button>
          <button
            type="button"
            class="call-action-pill accept"
            data-testid="accept-call-btn"
            @click="call.acceptIncomingCall"
          >
            <ChatIcon :name="session.mediaKind === 'video' ? 'video' : 'phone'" :size="18" />
            <span>{{ t('call.acceptBtn') }}</span>
          </button>
        </div>
      </div>
    </Transition>

    <!-- 2. 最小化可拖拽画中画胶囊（PiP Mini Bar） -->
    <Transition name="pip-pop">
      <div
        v-if="session.state !== 'incoming' && session.minimized"
        ref="pipMiniBarRef"
        class="pip-mini-bar"
        :class="{ 'is-dragging': isDraggingMini }"
        data-testid="call-pip-mini-bar"
        :title="t('call.expandBtn')"
        :style="{ transform: `translate3d(${miniPos.x}px, ${miniPos.y}px, 0)` }"
        @pointerdown="startMiniDrag"
        @click="handleMiniExpand"
      >
        <UserAvatar
          :src="session.peerAvatar"
          :name="session.peerName"
          :seed="session.peerId ?? 0"
          :size="30"
        />
        <div class="pip-mini-meta">
          <span class="pip-mini-name">{{ session.peerName }}</span>
          <span class="pip-mini-status">
            <span class="stage-status-dot" :class="stageStatusDotClass" aria-hidden="true" />
            <span class="tabular-nums">{{ statusLine }}</span>
          </span>
        </div>
        <div class="pip-mini-controls" @click.stop @pointerdown.stop>
          <button
            type="button"
            class="mini-circle-btn"
            :class="{ active: session.muted }"
            :title="session.muted ? t('call.unmuteBtn') : t('call.muteBtn')"
            :aria-label="session.muted ? t('call.unmuteBtn') : t('call.muteBtn')"
            @click="call.toggleMute"
          >
            <ChatIcon :name="session.muted ? 'mic-off' : 'mic'" :size="14" />
          </button>
          <button
            type="button"
            class="mini-circle-btn danger"
            :title="t('call.hangupBtn')"
            :aria-label="t('call.hangupBtn')"
            @click="call.hangupCall"
          >
            <ChatIcon name="phone-off" :size="14" />
          </button>
        </div>
      </div>
    </Transition>

    <!-- 3. 全屏静奢安全通话主视图 -->
    <Transition name="call-stage-zoom">
      <div
        v-if="session.state !== 'incoming' && !session.minimized"
        class="fullscreen-call"
        :class="{
          'is-video': isVideoMode,
          'has-remote-video': isVideoMode && session.remoteVideoActive
        }"
        role="dialog"
        aria-modal="true"
        data-testid="fullscreen-call-view"
      >
        <!-- 远端视频画布 -->
        <video
          v-if="isVideoMode"
          ref="remoteVideoRef"
          autoplay
          playsinline
          webkit-playsinline="true"
          class="remote-video-canvas"
        />

        <!-- 顶部精密安全徽章 + 校验入口 + 唯一最小化按钮 -->
        <header class="call-topbar">
          <div class="topbar-badges">
            <span class="e2ee-pill">
              <ChatIcon name="shield-verified" :size="13" class="e2ee-shield-icon" />
              <span>{{ t('call.e2eeShortBadge') }}</span>
            </span>

            <el-popover
              v-if="session.safetyEmojis.length === 4"
              placement="bottom-start"
              :width="284"
              trigger="click"
            >
              <template #reference>
                <button
                  type="button"
                  class="verify-trigger-pill"
                  data-testid="call-safety-emojis"
                  :title="t('call.verifyEmojisTitle')"
                  :aria-label="t('call.verifyEmojisTitle')"
                >
                  <ChatIcon name="key" :size="12" class="verify-trigger-icon" />
                  <span>{{ t('call.verifyShortBtn') }}</span>
                </button>
              </template>
              <div class="verify-popover">
                <div class="verify-popover-head">
                  <ChatIcon name="shield-verified" :size="14" class="verify-popover-shield" />
                  <div class="verify-popover-title">{{ t('call.verifyEmojisTitle') }}</div>
                </div>
                <div class="verify-popover-meta">{{ t('call.verifyProtocolMeta') }}</div>
                <div class="verify-code-card" aria-label="Safety verification symbols">
                  <span v-for="(em, i) in session.safetyEmojis" :key="i" class="verify-code-cell">
                    {{ em }}
                  </span>
                </div>
                <p class="verify-popover-desc">{{ t('call.verifyEmojisDesc') }}</p>
              </div>
            </el-popover>
          </div>

          <button
            v-if="session.state !== 'ended'"
            type="button"
            class="top-minimize-btn"
            data-testid="call-minimize-btn"
            :title="t('call.minimizeBtn')"
            :aria-label="t('call.minimizeBtn')"
            @click="call.setMinimized(true)"
          >
            <ChatIcon name="minimize-2" :size="17" />
          </button>
        </header>

        <!-- 语音模式 / 无远端视频画面时的居中静奢舞台 -->
        <div v-if="!isVideoMode || !session.remoteVideoActive" class="voice-stage">
          <div class="voice-avatar-stage">
            <span
              v-if="session.state === 'outgoing' || session.state === 'connecting'"
              class="breath-ring"
              aria-hidden="true"
            />
            <div class="voice-avatar-frame">
              <UserAvatar
                :src="session.peerAvatar"
                :name="session.peerName"
                :seed="session.peerId ?? 0"
                :size="108"
              />
            </div>
          </div>
          <h2 class="stage-peer-name">{{ session.peerName }}</h2>
          <div class="stage-status">
            <span
              v-if="session.state !== 'ended'"
              class="stage-status-dot"
              :class="stageStatusDotClass"
              aria-hidden="true"
            />
            <span class="tabular-nums">{{ statusLine }}</span>
          </div>
        </div>

        <!-- 视频模式状态角标（有远端视频时显示在顶部居中） -->
        <div v-else class="video-status-pill">
          <span class="stage-status-dot" :class="stageStatusDotClass" aria-hidden="true" />
          <span class="video-status-name">{{ session.peerName }}</span>
          <span class="video-status-sep" aria-hidden="true">·</span>
          <span class="tabular-nums">{{ statusLine }}</span>
        </div>

        <!-- 本地自拍预览画中画（支持四角平滑停靠 + 镜像） -->
        <div
          v-if="isVideoMode && session.cameraEnabled"
          class="local-pip-preview"
          :class="`corner-${localCorner}`"
          data-testid="local-video-preview"
          @click="cycleLocalCorner"
        >
          <video
            ref="localVideoRef"
            autoplay
            muted
            playsinline
            webkit-playsinline="true"
            class="local-video-el"
            :class="{ mirrored: session.facingMode === 'user' }"
          />
        </div>

        <!-- 底部哑光控制胶囊（去重最小化按钮 + 11px 极简标签） -->
        <footer class="call-controls-dock">
          <div class="controls-capsule">
            <div class="ctrl-item">
              <button
                type="button"
                class="ctrl-btn"
                :class="{ active: session.muted }"
                data-testid="call-mute-btn"
                :title="session.muted ? t('call.unmuteBtn') : t('call.muteBtn')"
                :aria-label="session.muted ? t('call.unmuteBtn') : t('call.muteBtn')"
                @click="call.toggleMute"
              >
                <ChatIcon :name="session.muted ? 'mic-off' : 'mic'" :size="20" />
              </button>
              <span class="ctrl-label">
                {{ session.muted ? t('call.unmuteShort') : t('call.muteShort') }}
              </span>
            </div>

            <div v-if="session.mediaKind === 'video'" class="ctrl-item">
              <button
                type="button"
                class="ctrl-btn"
                :class="{ active: !session.cameraEnabled }"
                data-testid="call-camera-btn"
                :title="session.cameraEnabled ? t('call.cameraOffBtn') : t('call.cameraOnBtn')"
                :aria-label="session.cameraEnabled ? t('call.cameraOffBtn') : t('call.cameraOnBtn')"
                @click="call.toggleCamera"
              >
                <ChatIcon :name="session.cameraEnabled ? 'video' : 'video-off'" :size="20" />
              </button>
              <span class="ctrl-label">
                {{ session.cameraEnabled ? t('call.cameraShort') : t('call.cameraOffShort') }}
              </span>
            </div>

            <div v-if="session.mediaKind === 'video' && session.cameraEnabled" class="ctrl-item">
              <button
                type="button"
                class="ctrl-btn"
                data-testid="call-flip-camera-btn"
                :title="t('call.flipCameraBtn')"
                :aria-label="t('call.flipCameraBtn')"
                @click="call.switchCamera"
              >
                <ChatIcon name="refresh-cw" :size="19" />
              </button>
              <span class="ctrl-label">{{ t('call.flipShort') }}</span>
            </div>

            <div class="ctrl-item">
              <button
                type="button"
                class="ctrl-btn hangup"
                data-testid="call-hangup-btn"
                :title="t('call.hangupBtn')"
                :aria-label="t('call.hangupBtn')"
                @click="call.hangupCall"
              >
                <ChatIcon name="phone-off" :size="21" />
              </button>
              <span class="ctrl-label">{{ t('call.hangupShort') }}</span>
            </div>
          </div>
        </footer>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { useWebRTCCall } from '@/composables/useWebRTCCall';
import { formatCallDuration } from '@/crypto/callSignalParser';
import { triggerNativeHaptic } from '@/utils/nativePlatform';

const { t } = useI18n();
const call = useWebRTCCall();
const session = call.session;

const remoteAudioRef = ref<HTMLAudioElement | null>(null);
const remoteVideoRef = ref<HTMLVideoElement | null>(null);
const localVideoRef = ref<HTMLVideoElement | null>(null);
const pipMiniBarRef = ref<HTMLElement | null>(null);

const localCorner = ref<'br' | 'bl' | 'tr' | 'tl'>('br');
const miniPos = reactive({ x: 0, y: 0 });
const isDraggingMini = ref(false);
let dragMoved = false;
let dragStartX = 0;
let dragStartY = 0;
let originX = 0;
let originY = 0;
let dragBaseLeft = 0;
let dragBaseTop = 0;
let dragPillWidth = 220;
let dragPillHeight = 48;

const PIP_EDGE_PADDING = 8;

const isVideoMode = computed(() => session.mediaKind === 'video');

const stageStatusDotClass = computed(() => {
  if (session.state === 'connected') {
    return session.networkQuality === 'reconnecting' ? 'is-reconnecting' : 'is-connected';
  }
  return 'is-connecting';
});

watch(
  () => session.state,
  (nextState, prevState) => {
    if (nextState === 'incoming' && prevState !== 'incoming') {
      void triggerNativeHaptic('medium');
    } else if (nextState === 'connected' && prevState !== 'connected') {
      void triggerNativeHaptic('light');
    } else if (nextState === 'ended' && prevState && prevState !== 'ended') {
      void triggerNativeHaptic('heavy');
    }
  },
  { immediate: true }
);

const statusLine = computed(() => {
  if (session.state === 'outgoing') return t('call.calling');
  if (session.state === 'connecting') return t('call.connecting');
  if (session.state === 'connected') {
    if (session.networkQuality === 'reconnecting') return t('call.reconnecting');
    return formatCallDuration(session.durationSec);
  }
  if (session.state === 'ended') {
    switch (session.endReason) {
      case 'peer_offline':
        return t('call.endedOffline');
      case 'busy':
        return t('call.endedBusy');
      case 'declined':
        return t('call.endedDeclined');
      case 'timeout':
        return t('call.endedTimeout');
      case 'forbidden':
        return t('call.endedForbidden');
      default:
        return t('call.endedLabel');
    }
  }
  return '';
});

function cycleLocalCorner(): void {
  const order: Array<'br' | 'bl' | 'tr' | 'tl'> = ['br', 'bl', 'tl', 'tr'];
  const nextIdx = (order.indexOf(localCorner.value) + 1) % order.length;
  localCorner.value = order[nextIdx];
}

function clampMiniPosition(nextX: number, nextY: number): { x: number; y: number } {
  if (typeof window === 'undefined') {
    return { x: nextX, y: nextY };
  }
  const minX = PIP_EDGE_PADDING - dragBaseLeft;
  const maxX = Math.max(minX, window.innerWidth - PIP_EDGE_PADDING - dragPillWidth - dragBaseLeft);
  const minY = PIP_EDGE_PADDING - dragBaseTop;
  const maxY = Math.max(minY, window.innerHeight - PIP_EDGE_PADDING - dragPillHeight - dragBaseTop);
  return {
    x: Math.min(maxX, Math.max(minX, nextX)),
    y: Math.min(maxY, Math.max(minY, nextY))
  };
}

function syncMiniBoundsFromElement(): boolean {
  const el = pipMiniBarRef.value;
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  dragPillWidth = rect.width || 220;
  dragPillHeight = rect.height || 48;
  dragBaseLeft = rect.left - miniPos.x;
  dragBaseTop = rect.top - miniPos.y;
  return true;
}

function handleViewportResize(): void {
  if (!session.minimized || !syncMiniBoundsFromElement()) return;
  const clamped = clampMiniPosition(miniPos.x, miniPos.y);
  miniPos.x = clamped.x;
  miniPos.y = clamped.y;
}

function onPointerMove(e: PointerEvent): void {
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  if (Math.hypot(dx, dy) > 4) {
    dragMoved = true;
    isDraggingMini.value = true;
  }
  const clamped = clampMiniPosition(originX + dx, originY + dy);
  miniPos.x = clamped.x;
  miniPos.y = clamped.y;
}

function onPointerUp(): void {
  isDraggingMini.value = false;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
}

function startMiniDrag(e: PointerEvent): void {
  dragMoved = false;
  isDraggingMini.value = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  originX = miniPos.x;
  originY = miniPos.y;
  syncMiniBoundsFromElement();
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
}

function handleMiniExpand(): void {
  if (dragMoved) return;
  call.setMinimized(false);
}

watch(
  () => session.minimized,
  (minimized) => {
    if (typeof window === 'undefined') return;
    if (minimized) {
      window.addEventListener('resize', handleViewportResize);
      handleViewportResize();
    } else {
      window.removeEventListener('resize', handleViewportResize);
    }
  },
  { flush: 'post' }
);

function bindMediaElement(el: HTMLMediaElement | null, stream: MediaStream | null): void {
  if (!el) return;
  if (el.srcObject !== stream) {
    el.srcObject = stream;
  }
  if (stream && typeof el.play === 'function') {
    void el.play().catch(() => {
      // Ignore autoplay rejection in restricted environments
    });
  }
}

watch(
  [call.remoteStream, remoteAudioRef, remoteVideoRef, () => session.state, () => session.minimized, isVideoMode],
  () => {
    const stream = call.remoteStream.value;
    bindMediaElement(remoteAudioRef.value, stream);
    bindMediaElement(remoteVideoRef.value, stream);
  },
  { flush: 'post', immediate: true }
);

watch(
  [call.localStream, localVideoRef, () => session.cameraEnabled, () => session.minimized, () => session.state, isVideoMode],
  () => {
    bindMediaElement(localVideoRef.value, call.localStream.value);
  },
  { flush: 'post', immediate: true }
);

onBeforeUnmount(() => {
  onPointerUp();
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleViewportResize);
  }
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.sr-audio {
  position: absolute;
  width: 0;
  height: 0;
  opacity: 0;
  pointer-events: none;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

.e2ee-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  background: @glass-bg;
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @top-highlight;
  color: @text-secondary;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.005em;

  .e2ee-shield-icon {
    color: @verified-color;
  }
}

/* 来电悬浮毛玻璃卡片（V1.4 双主题静奢体系） */
.incoming-card {
  position: fixed;
  top: calc(20px + env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  z-index: 2600;
  width: min(360px, calc(100vw - 24px));
  padding: 16px 18px 18px;
  border-radius: @radius-xl;
  background: @glass-bg;
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow, @top-highlight;
  color: @text-primary;
}

.incoming-top {
  display: flex;
  justify-content: center;
  margin-bottom: 14px;
}

.incoming-peer {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 18px;
}

.avatar-halo {
  position: relative;
  border-radius: 50%;
  padding: 3px;
  border: 1px solid @border-color;
  background: @bg-surface;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  animation: incoming-pulse 2.6s @ease-spring infinite;
}

@keyframes incoming-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(15, 23, 42, 0.12);
  }
  50% {
    box-shadow: 0 0 0 8px rgba(15, 23, 42, 0);
  }
}

@keyframes incoming-pulse-dark {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.14);
  }
  50% {
    box-shadow: 0 0 0 8px rgba(255, 255, 255, 0);
  }
}

:global(html[data-theme='dark']) .avatar-halo {
  animation-name: incoming-pulse-dark;
}

.incoming-meta {
  min-width: 0;
  flex: 1;
}

.incoming-name {
  font-size: 16.5px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.incoming-kind {
  margin-top: 4px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: @text-secondary;
}

.incoming-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.call-action-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  border: none;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 600;
  color: #ffffff;
  cursor: pointer;
  transition: transform 0.14s @ease-spring, background-color 0.14s ease;

  &.decline {
    background: #dc2626;

    &:hover {
      background: #b91c1c;
    }
  }

  &.accept {
    background: #059669;

    &:hover {
      background: #047857;
    }
  }

  &:active {
    transform: scale(0.97);
  }
}

/* 最小化悬浮胶囊（V1.4 双主题毛玻璃 + 精简两钮） */
.pip-mini-bar {
  position: fixed;
  top: calc(16px + env(safe-area-inset-top));
  right: 16px;
  z-index: 2600;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px 6px 7px;
  border-radius: 999px;
  background: @glass-bg;
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow, @top-highlight;
  color: @text-primary;
  cursor: pointer;
  user-select: none;
  touch-action: none;
  transition: background-color 0.16s ease, border-color 0.16s ease;

  &:hover {
    border-color: @border-color;
  }

  &.is-dragging {
    cursor: grabbing;
  }
}

.pip-mini-meta {
  display: flex;
  flex-direction: column;
  min-width: 68px;
  max-width: 132px;
}

.pip-mini-name {
  font-size: 12.5px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pip-mini-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: @text-secondary;
}

.pip-mini-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.mini-circle-btn {
  width: 28px;
  height: 28px;
  border: 1px solid @border-subtle;
  border-radius: 50%;
  background: @bg-subtle;
  color: @text-primary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, transform 0.14s @ease-spring;

  &:hover {
    background: @bg-hover;
  }

  &:active {
    transform: scale(0.94);
  }

  &.active {
    background: #0f172a;
    border-color: #0f172a;
    color: #ffffff;
  }

  &.danger {
    background: #dc2626;
    border-color: transparent;
    color: #ffffff;

    &:hover {
      background: #b91c1c;
    }
  }
}

:global(html[data-theme='dark']) .mini-circle-btn.active {
  background: #f8fafc;
  border-color: #f8fafc;
  color: #0f172a;
}

/* 全屏静奢安全通话主视图（严格对齐 V1.4 Light / Dark / Video Overlay 三态） */
.fullscreen-call {
  --pip-w: 118px;
  --pip-h: 164px;
  position: fixed;
  inset: 0;
  z-index: 2550;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: @bg-page;
  color: @text-primary;
  overflow: hidden;
  padding: calc(18px + env(safe-area-inset-top)) 22px calc(26px + env(safe-area-inset-bottom));

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 0;
    background: radial-gradient(ellipse 70% 45% at 50% 0%, rgba(15, 23, 42, 0.035), transparent 70%);
  }

  .e2ee-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    background: @glass-bg;
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    border: 1px solid @glass-border;
    box-shadow: @top-highlight;
    color: @text-secondary;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.005em;

    .e2ee-shield-icon {
      color: @verified-color;
    }
  }

  &.is-video.has-remote-video {
    background: #070a10;
    color: #f8fafc;

    &::before {
      height: 152px;
      bottom: auto;
      z-index: 1;
      background: linear-gradient(to bottom, rgba(7, 10, 16, 0.58), transparent);
    }

    &::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 184px;
      pointer-events: none;
      z-index: 1;
      background: linear-gradient(to top, rgba(7, 10, 16, 0.62), transparent);
    }

    .e2ee-pill,
    .verify-trigger-pill,
    .top-minimize-btn {
      background: rgba(11, 15, 23, 0.72);
      border-color: rgba(255, 255, 255, 0.12);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
      color: rgba(248, 250, 252, 0.84);
    }

    .e2ee-pill .e2ee-shield-icon {
      color: #34d399;
    }

    .verify-trigger-pill:hover,
    .top-minimize-btn:hover {
      background: rgba(15, 23, 42, 0.86);
      color: #f8fafc;
    }

    .controls-capsule {
      background: rgba(11, 15, 23, 0.72);
      border-color: rgba(255, 255, 255, 0.12);
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }

    .ctrl-btn:not(.hangup) {
      background: rgba(255, 255, 255, 0.10);
      border-color: rgba(255, 255, 255, 0.12);
      color: #f8fafc;
      box-shadow: none;

      &:hover {
        background: rgba(255, 255, 255, 0.17);
      }

      &.active {
        background: #f8fafc;
        border-color: #f8fafc;
        color: #0f172a;
      }
    }

    .ctrl-label {
      color: rgba(248, 250, 252, 0.78);
    }
  }
}

:global(html[data-theme='dark']) .fullscreen-call {
  &:not(.has-remote-video)::before {
    background: radial-gradient(ellipse 70% 45% at 50% 0%, rgba(148, 163, 184, 0.075), transparent 70%);
  }

  .breath-ring {
    border-color: rgba(255, 255, 255, 0.14);
  }

  .voice-avatar-frame {
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
  }

  .ctrl-btn:not(.hangup) {
    background: rgba(255, 255, 255, 0.10);
    border-color: rgba(255, 255, 255, 0.12);
    color: #f8fafc;
    box-shadow: none;

    &:hover {
      background: rgba(255, 255, 255, 0.16);
    }

    &.active {
      background: #f8fafc;
      border-color: #f8fafc;
      color: #0f172a;
    }
  }
}

.remote-video-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: 0;
}

.call-topbar {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.topbar-badges {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.verify-trigger-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid @glass-border;
  background: @glass-bg;
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: @top-highlight;
  color: @text-secondary;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.005em;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, transform 0.16s @ease-spring;

  .verify-trigger-icon {
    opacity: 0.85;
  }

  &:hover {
    background: @bg-hover;
    color: @text-primary;
  }

  &:active {
    transform: scale(0.97);
  }
}

.verify-popover {
  padding: 4px 2px;
}

.verify-popover-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.verify-popover-shield {
  color: @verified-color;
}

.verify-popover-title {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  letter-spacing: -0.01em;
}

.verify-popover-meta {
  margin-top: 3px;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: @text-muted;
}

.verify-code-card {
  margin: 12px 0 10px;
  padding: 10px 8px;
  border-radius: 12px;
  background: @code-bg;
  border: 1px solid @border-subtle;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  align-items: center;
  text-align: center;
}

.verify-code-cell {
  font-size: 20px;
  line-height: 1.3;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.verify-popover-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: @text-secondary;
}

.top-minimize-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid @glass-border;
  background: @glass-bg;
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: @top-highlight;
  color: @text-primary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.16s ease, transform 0.16s @ease-spring;

  &:hover {
    background: @bg-hover;
  }

  &:active {
    transform: scale(0.95);
  }
}

.voice-stage {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}

.voice-avatar-stage {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.voice-avatar-frame {
  position: relative;
  z-index: 1;
  border-radius: 50%;
  padding: 3px;
  border: 1px solid @border-color;
  background: @bg-surface;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.breath-ring {
  position: absolute;
  inset: -14px;
  border-radius: 50%;
  border: 1px solid rgba(15, 23, 42, 0.10);
  pointer-events: none;
  animation: quiet-breath 3.2s @ease-spring infinite;
}

@keyframes quiet-breath {
  0%,
  100% {
    transform: scale(0.96);
    opacity: 0.72;
  }
  50% {
    transform: scale(1.1);
    opacity: 0.18;
  }
}

.stage-peer-name {
  margin: 22px 0 6px;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: @text-primary;
}

.stage-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 500;
  color: @text-secondary;
}

.stage-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;

  &.is-connected {
    background: @verified-color;
  }

  &.is-connecting {
    background: @text-muted;
  }

  &.is-reconnecting {
    background: #d97706;
  }
}

.video-status-pill {
  position: relative;
  z-index: 2;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(11, 15, 23, 0.72);
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: #f8fafc;
  font-size: 13px;
  font-weight: 500;

  .video-status-sep {
    opacity: 0.5;
  }
}

.local-pip-preview {
  position: absolute;
  z-index: 3;
  width: var(--pip-w);
  height: var(--pip-h);
  border-radius: 18px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.20);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
  background: #0b0f17;
  cursor: pointer;
  transition: top 0.28s @ease-spring, left 0.28s @ease-spring, width 0.24s @ease-spring, height 0.24s @ease-spring;

  &.corner-br {
    left: calc(100% - var(--pip-w) - 18px);
    top: calc(100% - var(--pip-h) - 128px - env(safe-area-inset-bottom));
  }
  &.corner-bl {
    left: 18px;
    top: calc(100% - var(--pip-h) - 128px - env(safe-area-inset-bottom));
  }
  &.corner-tr {
    left: calc(100% - var(--pip-w) - 18px);
    top: calc(74px + env(safe-area-inset-top));
  }
  &.corner-tl {
    left: 18px;
    top: calc(74px + env(safe-area-inset-top));
  }
}

.local-video-el {
  width: 100%;
  height: 100%;
  object-fit: cover;

  &.mirrored {
    transform: scaleX(-1);
  }
}

.call-controls-dock {
  position: relative;
  z-index: 2;
  display: flex;
  justify-content: center;
}

.controls-capsule {
  display: inline-flex;
  align-items: flex-start;
  justify-content: center;
  gap: 18px;
  padding: 12px 20px;
  border-radius: 28px;
  background: @glass-bg;
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow, @top-highlight;
  max-width: calc(100vw - 24px);
}

.ctrl-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 54px;
}

.ctrl-btn {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  border: 1px solid @border-color;
  background: @bg-surface;
  color: @text-primary;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.16s @ease-spring, background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;

  &:hover {
    background: @bg-hover;
  }

  &:active {
    transform: scale(0.94);
  }

  &.active {
    background: #0f172a;
    border-color: #0f172a;
    color: #ffffff;
    box-shadow: none;
  }

  &.hangup {
    background: #dc2626;
    border-color: transparent;
    color: #ffffff;
    box-shadow: none;

    &:hover {
      background: #b91c1c;
    }
  }
}

.ctrl-label {
  font-size: 11px;
  font-weight: 500;
  line-height: 1.2;
  color: @text-secondary;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

@media (max-width: 480px) {
  .fullscreen-call {
    --pip-w: 96px;
    --pip-h: 136px;
    padding: calc(14px + env(safe-area-inset-top)) 14px calc(20px + env(safe-area-inset-bottom));
  }

  .controls-capsule {
    gap: 12px;
    padding: 11px 16px;
  }

  .ctrl-item {
    min-width: 52px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .breath-ring,
  .avatar-halo {
    animation: none;
  }

  .local-pip-preview,
  .ctrl-btn,
  .call-action-pill,
  .mini-circle-btn,
  .verify-trigger-pill,
  .top-minimize-btn {
    transition: none;
  }
}

.call-card-slide-enter-active,
.call-card-slide-leave-active {
  transition: transform 0.24s @ease-spring, opacity 0.2s ease;
}

.call-card-slide-enter-from,
.call-card-slide-leave-to {
  opacity: 0;
  transform: translate(-50%, -18px);
}

.pip-pop-enter-active {
  transition: opacity 200ms @ease-out-expo;
}

.pip-pop-leave-active {
  transition: opacity @dur-fast ease;
}

.pip-pop-enter-from,
.pip-pop-leave-to {
  opacity: 0;
}

.call-stage-zoom-enter-active {
  transition:
    opacity 220ms @ease-out-expo,
    transform 220ms @ease-out-expo;
}

.call-stage-zoom-leave-active {
  transition:
    opacity 150ms ease,
    transform 150ms ease;
}

.call-stage-zoom-enter-from,
.call-stage-zoom-leave-to {
  opacity: 0;
  transform: scale(0.975);
}
</style>
