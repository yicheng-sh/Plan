<template>
  <!-- 全屏应用密码锁 -->
  <div v-if="isLocked" class="lock-overlay" role="dialog" aria-modal="true" :aria-label="t('privacy.lockedTitle')">
    <div class="lock-card">
      <div class="lock-emblem" aria-hidden="true">
        <ChatIcon name="shield-e2ee" :size="30" :stroke-width="1.8" />
      </div>
      <h2>{{ t('privacy.lockedTitle') }}</h2>
      <p>{{ t('privacy.lockedSubtitle') }}</p>

      <div class="unlock-form">
        <el-input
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

  <!-- 切出窗口自动高斯模糊防窥遮罩 -->
  <div v-else-if="isBackgroundBlurred" class="blur-overlay" aria-hidden="true">
    <div class="blur-badge">
      <ChatIcon name="shield-verified" :size="16" class="blur-shield" />
      <span>{{ t('privacy.blurBadge') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { MAX_LOCK_FAILED_ATTEMPTS } from '@/utils/privacyLock';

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

const passcodeInput = ref('');
const errorMsg = ref('');
const verifying = ref(false);

async function handleUnlock(): Promise<void> {
  if (cooldownRemainingSec.value > 0) {
    return;
  }
  if (!passcodeInput.value) {
    errorMsg.value = t('privacy.unlockPlaceholder');
    return;
  }
  errorMsg.value = '';
  verifying.value = true;
  try {
    const ok = await unlockWithPasscode(passcodeInput.value);
    if (ok) {
      passcodeInput.value = '';
    } else if (cooldownRemainingSec.value > 0) {
      passcodeInput.value = '';
      errorMsg.value = t('privacy.cooldownNotice', { sec: cooldownRemainingSec.value });
    } else {
      const left = Math.max(1, MAX_LOCK_FAILED_ATTEMPTS - settings.failedAttempts);
      errorMsg.value = t('privacy.wrongPasscodeAttempts', { left });
    }
  } finally {
    verifying.value = false;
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
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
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
    margin: 0 0 20px;
    font-size: 13px;
    color: @text-secondary;
    line-height: 1.5;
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
  box-shadow: 0 10px 26px @verified-glow;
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
  border: none;
  background: transparent;
  color: @text-muted;
  font-size: 12px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: @radius-sm;
  transition: color 0.14s ease, background-color 0.14s ease;

  &:hover {
    color: @danger-color;
    background-color: @danger-soft;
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
</style>
