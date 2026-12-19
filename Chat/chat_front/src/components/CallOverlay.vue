<template>
  <div v-if="session.state !== 'idle'" class="call-layer" data-testid="call-overlay">
    <!-- Hidden remote audio sink so voice calls always play cleanly even in minimized PiP -->
    <audio ref="remoteAudioRef" autoplay playsinline class="sr-audio" />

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
            <ChatIcon name="shield-verified" :size="13" />
            <span>{{ t('call.encryptedBadge') }}</span>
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
    <div
      v-if="session.state !== 'incoming' && session.minimized"
      class="pip-mini-bar"
      data-testid="call-pip-mini-bar"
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
          <span class="live-dot" :class="session.networkQuality" />
          <span class="tabular-nums">{{ statusLine }}</span>
        </span>
      </div>
      <div class="pip-mini-controls" @click.stop @pointerdown.stop>
        <button
          type="button"
          class="mini-circle-btn"
          :class="{ active: session.muted }"
          :title="session.muted ? t('call.unmuteBtn') : t('call.muteBtn')"
          @click="call.toggleMute"
        >
          <ChatIcon :name="session.muted ? 'mic-off' : 'mic'" :size="15" />
        </button>
        <button
          type="button"
          class="mini-circle-btn"
          :title="t('call.expandBtn')"
          @click="call.setMinimized(false)"
        >
          <ChatIcon name="maximize-2" :size="15" />
        </button>
        <button
          type="button"
          class="mini-circle-btn danger"
          :title="t('call.hangupBtn')"
          @click="call.hangupCall"
        >
          <ChatIcon name="phone-off" :size="15" />
        </button>
      </div>
    </div>

    <!-- 3. 全屏毛玻璃通话主视图 -->
    <div
      v-if="session.state !== 'incoming' && !session.minimized"
      class="fullscreen-call"
      :class="{ 'is-video': isVideoMode }"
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
        class="remote-video-canvas"
      />

      <!-- 顶部加密护盾 + 4 枚安全短码 + 最小化 -->
      <header class="call-topbar">
        <div class="topbar-badges">
          <span class="e2ee-pill">
            <ChatIcon name="shield-verified" :size="14" />
            <span>{{ t('call.encryptedBadge') }}</span>
          </span>

          <el-popover
            v-if="session.safetyEmojis.length === 4"
            placement="bottom-start"
            :width="270"
            trigger="click"
          >
            <template #reference>
              <button
                type="button"
                class="emoji-verify-pill"
                data-testid="call-safety-emojis"
                :title="t('call.verifyEmojisTitle')"
              >
                <span v-for="(em, i) in session.safetyEmojis" :key="i">{{ em }}</span>
              </button>
            </template>
            <div class="verify-popover">
              <div class="verify-popover-title">{{ t('call.verifyEmojisTitle') }}</div>
              <div class="verify-popover-emojis">{{ session.safetyEmojis.join('  ') }}</div>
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
          <ChatIcon name="minimize-2" :size="18" />
        </button>
      </header>

      <!-- 语音模式 / 无远端视频画面时的居中人像 -->
      <div v-if="!isVideoMode || !session.remoteVideoActive" class="voice-stage">
        <div class="voice-avatar-stage" :class="{ pulsing: session.state === 'outgoing' || session.state === 'connected' }">
          <span class="wave-ring r1" aria-hidden="true" />
          <span class="wave-ring r2" aria-hidden="true" />
          <UserAvatar
            :src="session.peerAvatar"
            :name="session.peerName"
            :seed="session.peerId ?? 0"
            :size="108"
          />
        </div>
        <h2 class="stage-peer-name">{{ session.peerName }}</h2>
        <div class="stage-status">
          <span v-if="session.state === 'connected'" class="live-dot" :class="session.networkQuality" />
          <span class="tabular-nums">{{ statusLine }}</span>
        </div>
      </div>

      <!-- 视频模式状态角标（有远端视频时显示在顶部居中） -->
      <div v-else class="video-status-pill">
        <span class="live-dot" :class="session.networkQuality" />
        <span>{{ session.peerName }}</span>
        <span>·</span>
        <span class="tabular-nums">{{ statusLine }}</span>
      </div>

      <!-- 本地自拍预览画中画（支持拖拽停靠四角 + 镜像） -->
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
          class="local-video-el"
          :class="{ mirrored: session.facingMode === 'user' }"
        />
      </div>

      <!-- 底部悬浮控制胶囊 -->
      <footer class="call-controls-dock">
        <div class="controls-capsule">
          <button
            type="button"
            class="ctrl-btn"
            :class="{ active: session.muted }"
            data-testid="call-mute-btn"
            :title="session.muted ? t('call.unmuteBtn') : t('call.muteBtn')"
            @click="call.toggleMute"
          >
            <ChatIcon :name="session.muted ? 'mic-off' : 'mic'" :size="20" />
          </button>

          <button
            v-if="session.mediaKind === 'video'"
            type="button"
            class="ctrl-btn"
            :class="{ active: !session.cameraEnabled }"
            data-testid="call-camera-btn"
            :title="session.cameraEnabled ? t('call.cameraOffBtn') : t('call.cameraOnBtn')"
            @click="call.toggleCamera"
          >
            <ChatIcon :name="session.cameraEnabled ? 'video' : 'video-off'" :size="20" />
          </button>

          <button
            v-if="session.mediaKind === 'video' && session.cameraEnabled"
            type="button"
            class="ctrl-btn"
            data-testid="call-flip-camera-btn"
            :title="t('call.flipCameraBtn')"
            @click="call.switchCamera"
          >
            <ChatIcon name="refresh-cw" :size="19" />
          </button>

          <button
            v-if="session.state !== 'ended'"
            type="button"
            class="ctrl-btn"
            :title="t('call.minimizeBtn')"
            @click="call.setMinimized(true)"
          >
            <ChatIcon name="minimize-2" :size="19" />
          </button>

          <button
            type="button"
            class="ctrl-btn hangup"
            data-testid="call-hangup-btn"
            :title="t('call.hangupBtn')"
            @click="call.hangupCall"
          >
            <ChatIcon name="phone-off" :size="21" />
          </button>
        </div>
      </footer>
    </div>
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

const localCorner = ref<'br' | 'bl' | 'tr' | 'tl'>('br');
const miniPos = reactive({ x: 0, y: 0 });
let dragMoved = false;
let dragStartX = 0;
let dragStartY = 0;
let originX = 0;
let originY = 0;

const isVideoMode = computed(() => session.mediaKind === 'video');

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

function onPointerMove(e: PointerEvent): void {
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  if (Math.hypot(dx, dy) > 4) {
    dragMoved = true;
  }
  miniPos.x = originX + dx;
  miniPos.y = originY + dy;
}

function onPointerUp(): void {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
}

function startMiniDrag(e: PointerEvent): void {
  dragMoved = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  originX = miniPos.x;
  originY = miniPos.y;
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
}

function handleMiniExpand(): void {
  if (dragMoved) return;
  call.setMinimized(false);
}

watch(
  [call.remoteStream, remoteAudioRef, remoteVideoRef],
  () => {
    const stream = call.remoteStream.value;
    if (remoteAudioRef.value) {
      remoteAudioRef.value.srcObject = stream;
    }
    if (remoteVideoRef.value) {
      remoteVideoRef.value.srcObject = stream;
    }
  },
  { flush: 'post' }
);

watch(
  [call.localStream, localVideoRef, () => session.cameraEnabled, () => session.minimized],
  () => {
    if (localVideoRef.value) {
      localVideoRef.value.srcObject = call.localStream.value;
    }
  },
  { flush: 'post' }
);

onBeforeUnmount(() => {
  onPointerUp();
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
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.34);
  color: #34d399;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

/* 来电悬浮毛玻璃卡片 */
.incoming-card {
  position: fixed;
  top: calc(20px + env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  z-index: 2600;
  width: min(360px, calc(100vw - 24px));
  padding: 16px 18px 18px;
  border-radius: 22px;
  background: rgba(17, 24, 39, 0.9);
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  color: #f8fafc;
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
  padding: 4px;
  background: radial-gradient(circle, rgba(16, 185, 129, 0.35), transparent 72%);
  animation: incoming-pulse 1.8s ease-in-out infinite;
}

@keyframes incoming-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.45);
  }
  50% {
    box-shadow: 0 0 0 12px rgba(16, 185, 129, 0);
  }
}

.incoming-meta {
  min-width: 0;
  flex: 1;
}

.incoming-name {
  font-size: 17px;
  font-weight: 700;
  color: #f8fafc;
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
  color: #94a3b8;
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
  border-radius: 999px;
  font-size: 14px;
  font-weight: 600;
  color: #ffffff;
  cursor: pointer;
  transition: transform 0.14s @ease-spring, filter 0.14s ease;

  &.decline {
    background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
  }

  &.accept {
    background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  }

  &:hover {
    filter: brightness(1.06);
  }

  &:active {
    transform: scale(0.96);
  }
}

/* 最小化悬浮胶囊 */
.pip-mini-bar {
  position: fixed;
  top: calc(16px + env(safe-area-inset-top));
  right: 16px;
  z-index: 2600;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px 7px 8px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.88);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.36);
  color: #f8fafc;
  cursor: grab;
  user-select: none;
  touch-action: none;

  &:active {
    cursor: grabbing;
  }
}

.pip-mini-meta {
  display: flex;
  flex-direction: column;
  min-width: 72px;
  max-width: 140px;
}

.pip-mini-name {
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pip-mini-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: #94a3b8;
}

.pip-mini-controls {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.mini-circle-btn {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  color: #f8fafc;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;

  &.active {
    background: rgba(245, 158, 11, 0.3);
    color: #fbbf24;
  }

  &.danger {
    background: #ef4444;
    color: #ffffff;
  }
}

/* 全屏通话视图 */
.fullscreen-call {
  position: fixed;
  inset: 0;
  z-index: 2550;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: radial-gradient(circle at 50% 28%, rgba(37, 99, 235, 0.24), rgba(11, 15, 23, 0.96) 72%);
  backdrop-filter: blur(28px);
  -webkit-backdrop-filter: blur(28px);
  color: #f8fafc;
  padding: calc(16px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom));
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

.emoji-verify-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(15, 23, 42, 0.55);
  backdrop-filter: blur(12px);
  font-size: 14px;
  cursor: pointer;
  transition: background-color 0.14s ease;

  &:hover {
    background: rgba(30, 41, 59, 0.8);
  }
}

.verify-popover-title {
  font-size: 13px;
  font-weight: 700;
  color: @text-primary;
}

.verify-popover-emojis {
  margin: 10px 0;
  font-size: 24px;
  text-align: center;
  letter-spacing: 4px;
}

.verify-popover-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
}

.top-minimize-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(15, 23, 42, 0.52);
  color: #f8fafc;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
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

  .wave-ring {
    position: absolute;
    inset: -14px;
    border-radius: 50%;
    border: 1.5px solid rgba(59, 130, 246, 0.32);
    opacity: 0;
  }

  &.pulsing .r1 {
    animation: voice-wave 2.4s ease-out infinite;
  }

  &.pulsing .r2 {
    animation: voice-wave 2.4s ease-out 1.2s infinite;
  }
}

@keyframes voice-wave {
  0% {
    transform: scale(0.92);
    opacity: 0.7;
  }
  100% {
    transform: scale(1.42);
    opacity: 0;
  }
}

.stage-peer-name {
  margin: 22px 0 6px;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.stage-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14.5px;
  color: #cbd5e1;
}

.video-status-pill {
  position: relative;
  z-index: 2;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.58);
  backdrop-filter: blur(12px);
  font-size: 13px;
  font-weight: 600;
}

.live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #10b981;

  &.connecting {
    background: #3b82f6;
  }

  &.reconnecting {
    background: #f59e0b;
  }
}

.local-pip-preview {
  position: absolute;
  z-index: 3;
  width: 118px;
  height: 164px;
  border-radius: 16px;
  overflow: hidden;
  border: 1.5px solid rgba(255, 255, 255, 0.25);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  background: #0f172a;
  cursor: pointer;

  &.corner-br {
    right: 18px;
    bottom: calc(106px + env(safe-area-inset-bottom));
  }
  &.corner-bl {
    left: 18px;
    bottom: calc(106px + env(safe-area-inset-bottom));
  }
  &.corner-tr {
    right: 18px;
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
  align-items: center;
  gap: 14px;
  padding: 12px 18px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.72);
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.42);
}

.ctrl-btn {
  width: 48px;
  height: 48px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.14);
  color: #f8fafc;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.14s @ease-spring, background-color 0.14s ease;

  &:hover {
    background: rgba(255, 255, 255, 0.22);
  }

  &:active {
    transform: scale(0.93);
  }

  &.active {
    background: #ffffff;
    color: #0f172a;
  }

  &.hangup {
    width: 56px;
    background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
    color: #ffffff;
    box-shadow: 0 6px 18px rgba(239, 68, 68, 0.42);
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
</style>
