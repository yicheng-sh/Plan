<template>
  <!-- 全屏应用密码锁 -->
  <div v-if="isLocked" class="lock-overlay" role="dialog" aria-modal="true" :aria-label="t('privacy.lockedTitle')">
    <div class="lock-card">
      <div class="lock-icon" aria-hidden="true">🔒</div>
      <h2>{{ t('privacy.lockedTitle') }}</h2>
      <p>{{ t('privacy.lockedSubtitle') }}</p>

      <div class="unlock-form">
        <el-input
          v-model="passcodeInput"
          type="password"
          show-password
          maxlength="8"
          :placeholder="t('privacy.unlockPlaceholder')"
          @keyup.enter="handleUnlock"
        />
        <el-button type="primary" class="unlock-btn" :loading="verifying" @click="handleUnlock">
          {{ t('privacy.unlockBtn') }}
        </el-button>
      </div>

      <p v-if="errorMsg" class="unlock-error">{{ errorMsg }}</p>
    </div>
  </div>

  <!-- 切出窗口自动高斯模糊防窥遮罩 -->
  <div v-else-if="isBackgroundBlurred" class="blur-overlay" aria-hidden="true">
    <div class="blur-badge">{{ t('privacy.blurBadge') }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';

const { t } = useI18n();
const { isLocked, isBackgroundBlurred, unlockWithPasscode } = usePrivacyGuard(false);

const passcodeInput = ref('');
const errorMsg = ref('');
const verifying = ref(false);

async function handleUnlock(): Promise<void> {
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
    } else {
      errorMsg.value = t('privacy.wrongPasscode');
    }
  } finally {
    verifying.value = false;
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.lock-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background-color: rgba(15, 23, 42, 0.88);
  backdrop-filter: blur(22px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.lock-card {
  width: 100%;
  max-width: 340px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-md;
  padding: 28px 24px;
  text-align: center;

  h2 {
    margin: 8px 0 6px;
    font-size: 18px;
    color: @text-primary;
  }

  p {
    margin: 0 0 18px;
    font-size: 13px;
    color: @text-secondary;
  }
}

.lock-icon {
  font-size: 32px;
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
}

.blur-overlay {
  position: fixed;
  inset: 0;
  z-index: 2500;
  background-color: rgba(248, 250, 252, 0.45);
  backdrop-filter: blur(20px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.blur-badge {
  padding: 8px 16px;
  border-radius: 999px;
  background-color: rgba(15, 23, 42, 0.78);
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
}
</style>
