<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('privacy.title')"
    width="460px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetInputs"
  >
    <el-alert
      type="info"
      :closable="false"
      show-icon
      class="security-note"
      :title="t('privacy.securityNote')"
    />

    <!-- 切出窗口自动模糊 -->
    <section class="setting-block">
      <div class="block-row">
        <div>
          <div class="block-title">{{ t('privacy.blurTitle') }}</div>
          <div class="block-desc">{{ t('privacy.blurDesc') }}</div>
        </div>
        <el-switch
          :model-value="settings.blurOnBackground"
          @update:model-value="handleToggleBlur"
        />
      </div>
    </section>

    <!-- 本地应用密码锁 -->
    <section class="setting-block">
      <div class="block-row">
        <div>
          <div class="block-title">{{ t('privacy.lockTitle') }}</div>
          <div class="block-desc">
            {{ settings.lockEnabled ? t('privacy.lockEnabledDesc') : t('privacy.lockDisabledDesc') }}
          </div>
        </div>
        <el-tag :type="settings.lockEnabled ? 'success' : 'info'" size="small">
          {{ settings.lockEnabled ? t('privacy.enabledTag') : t('privacy.disabledTag') }}
        </el-tag>
      </div>

      <template v-if="settings.lockEnabled">
        <div class="timeout-row">
          <span class="field-label">{{ t('privacy.autoLockLabel') }}</span>
          <el-select
            :model-value="settings.autoLockSeconds"
            size="small"
            style="width: 210px"
            @update:model-value="handleTimeoutChange"
          >
            <el-option
              v-for="opt in AUTO_LOCK_OPTIONS"
              :key="opt.seconds"
              :label="timeoutLabel(opt.seconds)"
              :value="opt.seconds"
            />
          </el-select>
        </div>

        <div class="lock-actions">
          <el-button size="small" type="primary" plain @click="handleLockNow">
            {{ t('privacy.lockNowBtn') }}
          </el-button>
          <el-button size="small" type="danger" plain @click="showDisableForm = !showDisableForm">
            {{ t('privacy.disableLockBtn') }}
          </el-button>
        </div>

        <div v-if="showDisableForm" class="sub-form">
          <el-input
            v-model="verifyPasscode"
            type="password"
            show-password
            maxlength="8"
            :placeholder="t('privacy.currentPasscodePlaceholder')"
            size="small"
          />
          <el-button size="small" type="danger" :loading="working" @click="handleDisableLock">
            {{ t('privacy.confirmDisableBtn') }}
          </el-button>
        </div>
      </template>

      <template v-else>
        <div class="enable-form">
          <el-input
            v-model="newPasscode"
            type="password"
            show-password
            maxlength="8"
            :placeholder="t('privacy.passcodePlaceholder')"
          />
          <el-input
            v-model="confirmPasscode"
            type="password"
            show-password
            maxlength="8"
            :placeholder="t('privacy.confirmPasscodePlaceholder')"
          />
          <el-select v-model="selectedTimeout" style="width: 100%">
            <el-option
              v-for="opt in AUTO_LOCK_OPTIONS"
              :key="opt.seconds"
              :label="timeoutLabel(opt.seconds)"
              :value="opt.seconds"
            />
          </el-select>
          <el-button type="primary" :loading="working" @click="handleEnableLock">
            {{ t('privacy.enableLockBtn') }}
          </el-button>
        </div>
      </template>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import {
  AUTO_LOCK_OPTIONS,
  validatePasscodeFormat,
  type AutoLockTimeoutSeconds
} from '@/utils/privacyLock';

defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { t } = useI18n();

const {
  settings,
  enableAppLock,
  disableAppLock,
  updateAutoLockSeconds,
  setBlurOnBackground,
  lockNow,
  unlockWithPasscode
} = usePrivacyGuard(false);

const newPasscode = ref('');
const confirmPasscode = ref('');
const verifyPasscode = ref('');
const selectedTimeout = ref<AutoLockTimeoutSeconds>(300);
const showDisableForm = ref(false);
const working = ref(false);

function resetInputs(): void {
  newPasscode.value = '';
  confirmPasscode.value = '';
  verifyPasscode.value = '';
  showDisableForm.value = false;
}

function handleToggleBlur(val: string | number | boolean): void {
  setBlurOnBackground(Boolean(val));
}

function timeoutLabel(seconds: AutoLockTimeoutSeconds): string {
  switch (seconds) {
    case 60:
      return t('privacy.timeout60');
    case 300:
      return t('privacy.timeout300');
    case 900:
      return t('privacy.timeout900');
    default:
      return t('privacy.timeout0');
  }
}

function handleTimeoutChange(val: AutoLockTimeoutSeconds): void {
  updateAutoLockSeconds(val);
  ElMessage.success(t('privacy.timeoutUpdated'));
}

async function handleEnableLock(): Promise<void> {
  if (!validatePasscodeFormat(newPasscode.value)) {
    ElMessage.warning(t('privacy.passcodeFormatWarn'));
    return;
  }
  if (newPasscode.value !== confirmPasscode.value) {
    ElMessage.warning(t('privacy.passcodeMismatchWarn'));
    return;
  }
  working.value = true;
  try {
    await enableAppLock(newPasscode.value, selectedTimeout.value);
    resetInputs();
    ElMessage.success(t('privacy.lockEnabledSuccess'));
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : t('privacy.lockEnableFailed'));
  } finally {
    working.value = false;
  }
}

async function handleDisableLock(): Promise<void> {
  if (!verifyPasscode.value) {
    ElMessage.warning(t('privacy.enterCurrentPasscodeWarn'));
    return;
  }
  working.value = true;
  try {
    const ok = await unlockWithPasscode(verifyPasscode.value);
    if (!ok) {
      ElMessage.error(t('privacy.currentPasscodeWrong'));
      return;
    }
    disableAppLock();
    resetInputs();
    ElMessage.success(t('privacy.lockDisabledSuccess'));
  } finally {
    working.value = false;
  }
}

function handleLockNow(): void {
  if (lockNow()) {
    emit('update:modelValue', false);
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.security-note {
  margin-bottom: 16px;
}

.setting-block {
  padding: 14px;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  margin-bottom: 12px;
}

.block-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.block-title {
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
}

.block-desc {
  margin-top: 2px;
  font-size: 12px;
  color: @text-secondary;
}

.timeout-row {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid @border-color;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.field-label {
  font-size: 13px;
  color: @text-secondary;
}

.lock-actions {
  margin-top: 12px;
  display: flex;
  gap: 8px;
}

.sub-form {
  margin-top: 10px;
  display: flex;
  gap: 8px;
}

.enable-form {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid @border-color;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>
