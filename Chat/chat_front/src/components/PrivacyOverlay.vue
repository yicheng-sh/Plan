<template>
  <!-- 全屏应用密码锁 -->
  <Transition name="privacy-fade">
    <div
      v-if="isLocked"
      class="lock-overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="t('privacy.lockedTitle')"
    >
      <div
        class="lock-card"
        :class="{ 'is-shaking': shakeError }"
        data-testid="privacy-lock-card"
      >
        <div class="lock-emblem" aria-hidden="true">
          <ChatIcon name="shield-e2ee" :size="30" :stroke-width="1.8" />
        </div>
        <h2>{{ t('privacy.lockedTitle') }}</h2>
        <p>{{ t('privacy.lockedSubtitle') }}</p>

        <div class="pin-dots-row" data-testid="pin-dots-row" aria-hidden="true">
          <span
            v-for="slot in 8"
            :key="slot"
            class="pin-dot"
            :class="{
              'is-filled': slot <= passcodeInput.length,
              'is-error': shakeError && slot <= Math.max(1, passcodeInput.length)
            }"
          />
        </div>

        <div class="unlock-form">
          <el-input
            ref="unlockInputRef"
            v-model="passcodeInput"
            type="password"
            show-password
            maxlength="8"
            :disabled="cooldownRemainingSec > 0 || verifying"
            :placeholder="t('privacy.unlockPlaceholder')"
            @keyup.enter="handleUnlock"
          />
          <el-button
            type="primary"
            class="unlock-btn"
            :loading="verifying"
            :disabled="cooldownRemainingSec > 0"
            @click="handleUnlock"
          >
            {{
              cooldownRemainingSec > 0
                ? t('privacy.cooldownBtn', { sec: cooldownRemainingSec })
                : t('privacy.unlockBtn')
            }}
          </el-button>
        </div>

        <p v-if="cooldownRemainingSec > 0" class="unlock-error" data-testid="lock-cooldown-msg">
          {{ t('privacy.cooldownNotice', { sec: cooldownRemainingSec }) }}
        </p>
        <p v-else-if="errorMsg" class="unlock-error">{{ errorMsg }}</p>

        <button
          type="button"
          class="forgot-pin-btn"
          data-testid="forgot-pin-logout-btn"
          @click="handleForgotPinLogout"
        >
          {{ t('privacy.forgotPinAction') }}
        </button>
      </div>
    </div>
  </Transition>

  <!-- 切出窗口自动高斯模糊防窥遮罩 -->
  <Transition name="privacy-fade">
    <div v-if="!isLocked && isBackgroundBlurred" class="blur-overlay" aria-hidden="true">
      <div class="blur-badge">
        <ChatIcon name="shield-verified" :size="16" class="blur-shield" />
        <span>{{ t('privacy.blurBadge') }}</span>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import type { InputInstance } from 'element-plus';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { pauseActiveMediaPlayback } from '@/utils/mediaUrlRegistry';
import { MAX_LOCK_FAILED_ATTEMPTS } from '@/utils/privacyLock';

const SHAKE_DURATION_MS = 380;

const { t } = useI18n();
const store = useStore();
const router = useRouter();
const {
  settings,
  isLocked,
  isBackgroundBlurred,
  cooldownRemainingSec,
  unlockWithPasscode,
  disableAppLock,
  resetOnLogout
} = usePrivacyGuard(false);

const unlockInputRef = ref<InputInstance>();
const passcodeInput = ref('');
const errorMsg = ref('');
const verifying = ref(false);
const shakeError = ref(false);
let shakeTimer: ReturnType<typeof setTimeout> | null = null;

function clearShakeTimer(): void {
  if (shakeTimer !== null) {
    clearTimeout(shakeTimer);
    shakeTimer = null;
  }
}

function triggerPinShake(): void {
  clearShakeTimer();
  shakeError.value = true;
  shakeTimer = setTimeout(() => {
    shakeTimer = null;
    shakeError.value = false;
  }, SHAKE_DURATION_MS);
}

function focusUnlockInput(): void {
  void nextTick(() => {
    if (cooldownRemainingSec.value === 0) {
      unlockInputRef.value?.focus();
    }
  });
}

watch(
  isLocked,
  (locked) => {
    if (locked) {
      pauseActiveMediaPlayback();
      focusUnlockInput();
    } else {
      clearShakeTimer();
      shakeError.value = false;
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  clearShakeTimer();
});

async function handleUnlock(): Promise<void> {
  if (cooldownRemainingSec.value > 0) {
    return;
  }
  if (!passcodeInput.value) {
    errorMsg.value = t('privacy.unlockPlaceholder');
    triggerPinShake();
    focusUnlockInput();
    return;
  }
  errorMsg.value = '';
  verifying.value = true;
  let shouldRefocus = false;
  try {
    const ok = await unlockWithPasscode(passcodeInput.value);
    if (ok) {
      passcodeInput.value = '';
      clearShakeTimer();
      shakeError.value = false;
    } else if (cooldownRemainingSec.value > 0) {
      passcodeInput.value = '';
      errorMsg.value = t('privacy.cooldownNotice', { sec: cooldownRemainingSec.value });
      triggerPinShake();
    } else {
      const left = Math.max(1, MAX_LOCK_FAILED_ATTEMPTS - settings.failedAttempts);
      errorMsg.value = t('privacy.wrongPasscodeAttempts', { left });
      triggerPinShake();
      shouldRefocus = true;
    }
  } finally {
    verifying.value = false;
    if (shouldRefocus) {
      focusUnlockInput();
    }
  }
}

async function handleForgotPinLogout(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('privacy.forgotPinConfirmBody'), t('privacy.forgotPinConfirmTitle'), {
      type: 'warning',
      confirmButtonText: t('account.confirmLogout'),
      cancelButtonText: t('common.cancel')
    });
  } catch {
    return;
  }
  passcodeInput.value = '';
  errorMsg.value = '';
  disableAppLock();
  resetOnLogout();
  await store.dispatch('logout', { clearLocalRecords: true });
  ElMessage.success(t('account.logoutSuccess'));
  await router.push({ name: 'login' });
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.lock-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: radial-gradient(circle at 50% 35%, rgba(16, 185, 129, 0.16), rgba(10, 15, 28, 0.92));
  backdrop-filter: blur(26px);
  -webkit-backdrop-filter: blur(26px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(20px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right))
    max(20px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left));
}

.lock-card {
  width: 100%;
  max-width: 350px;
  background: @bg-elevated;
  border: 1px solid @glass-border;
  border-radius: 24px;
  box-shadow: @elevated-shadow;
  padding: 30px 26px;
  text-align: center;

  h2 {
    margin: 14px 0 6px;
    font-size: 18px;
    font-weight: 700;
    color: @text-primary;
  }

  p {
    margin: 0 0 14px;
    font-size: 13px;
    color: @text-secondary;
    line-height: 1.5;
  }
}

.pin-dots-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  margin: 0 0 16px;
  height: 14px;
}

.pin-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background-color: @bg-subtle;
  border: 1.5px solid @border-color;
  transition:
    transform 180ms @ease-spring,
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    box-shadow @dur-fast ease;

  &.is-filled {
    background-color: @verified-color;
    border-color: @verified-color;
    box-shadow: 0 0 10px @verified-glow;
    transform: scale(1.2);
  }

  &.is-error {
    background-color: @danger-color;
    border-color: @danger-color;
    box-shadow: 0 0 10px rgba(239, 68, 68, 0.35);
    transform: scale(1.1);
  }
}

.lock-emblem {
  width: 60px;
  height: 60px;
  margin: 0 auto;
  border-radius: 20px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow:
    0 10px 26px @verified-glow,
    0 0 0 6px @verified-bg;
}

.unlock-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.unlock-btn {
  width: 100%;
}

.unlock-error {
  margin: 10px 0 0 !important;
  color: @danger-color !important;
  font-size: 12px !important;
  font-weight: 500;
}

.forgot-pin-btn {
  margin-top: 16px;
  min-height: 36px;
  border: none;
  background: transparent;
  color: @text-muted;
  font-size: 12px;
  cursor: pointer;
  padding: 6px 10px;
  border-radius: @radius-sm;
  transition: color @dur-fast ease, background-color @dur-fast ease;

  &:hover {
    color: @danger-color;
    background-color: @danger-soft;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.blur-overlay {
  position: fixed;
  inset: 0;
  z-index: 2500;
  background-color: rgba(15, 23, 42, 0.36);
  backdrop-filter: blur(24px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.blur-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 18px;
  border-radius: 999px;
  background: @glass-bg;
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow;
  color: @text-primary;
  font-size: 13.5px;
  font-weight: 600;
}

.blur-shield {
  color: @verified-color;
}

.lock-card.is-shaking {
  animation: pin-shake 380ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
}

@keyframes pin-shake {
  0%,
  100% {
    transform: translateX(0);
  }
  18% {
    transform: translateX(-7px);
  }
  36% {
    transform: translateX(6px);
  }
  54% {
    transform: translateX(-5px);
  }
  72% {
    transform: translateX(4px);
  }
  88% {
    transform: translateX(-2px);
  }
}

.privacy-fade-enter-active {
  transition: opacity @dur-base @ease-out-expo;

  .lock-card,
  .blur-badge {
    transition:
      opacity @dur-base @ease-out-expo,
      transform @dur-base @ease-out-expo;
  }
}

.privacy-fade-leave-active {
  transition: opacity @dur-fast ease;

  .lock-card,
  .blur-badge {
    transition:
      opacity @dur-fast ease,
      transform @dur-fast ease;
  }
}

.privacy-fade-enter-from,
.privacy-fade-leave-to {
  opacity: 0;

  .lock-card,
  .blur-badge {
    opacity: 0;
    transform: scale(0.95);
  }
}
</style>
