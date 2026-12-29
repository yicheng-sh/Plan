<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('privacy.title')"
    width="470px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetInputs"
  >
    <div class="security-hero">
      <div class="hero-shield">
        <ChatIcon name="shield-e2ee" :size="20" />
      </div>
      <div class="hero-note">{{ t('privacy.securityNote') }}</div>
    </div>

    <!-- 切出窗口自动模糊 -->
    <section class="setting-block">
      <div class="block-row">
        <div class="block-copy">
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
        <div class="block-copy">
          <div class="block-title">{{ t('privacy.lockTitle') }}</div>
          <div class="block-desc">
            {{ settings.lockEnabled ? t('privacy.lockEnabledDesc') : t('privacy.lockDisabledDesc') }}
          </div>
        </div>
        <span class="status-pill" :class="{ active: settings.lockEnabled }">
          <ChatIcon v-if="settings.lockEnabled" name="shield-verified" :size="13" />
          <span>{{ settings.lockEnabled ? t('privacy.enabledTag') : t('privacy.disabledTag') }}</span>
        </span>
      </div>

      <template v-if="settings.lockEnabled">
        <div class="timeout-row">
          <span class="field-label">{{ t('privacy.autoLockLabel') }}</span>
          <el-select
            :model-value="settings.autoLockSeconds"
            size="small"
            class="timeout-select"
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
          <el-button size="small" plain data-testid="toggle-change-pin-btn" @click="toggleChangeForm">
            {{ t('privacy.changeLockBtn') }}
          </el-button>
          <el-button size="small" type="danger" plain @click="toggleDisableForm">
            {{ t('privacy.disableLockBtn') }}
          </el-button>
        </div>

        <Transition name="fold-panel" mode="out-in">
          <div v-if="showChangeForm" key="change-pin" class="enable-form" data-testid="change-pin-form">
            <el-input
              ref="firstChangeInputRef"
              v-model="verifyPasscode"
              type="password"
              show-password
              maxlength="8"
              :placeholder="t('privacy.currentPasscodePlaceholder')"
              @keyup.enter="handleChangeLock"
            />
            <el-input
              v-model="newPasscode"
              type="password"
              show-password
              maxlength="8"
              :placeholder="t('privacy.newPasscodePlaceholder')"
              @keyup.enter="handleChangeLock"
            />
            <div class="pin-len-dots" data-testid="pin-length-indicator" aria-hidden="true">
              <span
                v-for="idx in 8"
                :key="idx"
                class="pin-len-dot"
                :class="{
                  filled: idx <= newPasscode.length,
                  valid: newPasscode.length >= 4 && idx <= newPasscode.length,
                  optional: idx > 4
                }"
              />
            </div>
            <el-input
              v-model="confirmPasscode"
              type="password"
              show-password
              maxlength="8"
              :placeholder="t('privacy.confirmPasscodePlaceholder')"
              @keyup.enter="handleChangeLock"
            />
            <el-button type="primary" class="enable-btn" :loading="working" @click="handleChangeLock">
              {{ t('privacy.confirmChangeBtn') }}
            </el-button>
          </div>

          <div v-else-if="showDisableForm" key="disable-pin" class="sub-form">
            <el-input
              ref="disableInputRef"
              v-model="verifyPasscode"
              type="password"
              show-password
              maxlength="8"
              :placeholder="t('privacy.currentPasscodePlaceholder')"
              @keyup.enter="handleDisableLock"
            />
            <el-button type="danger" :loading="working" @click="handleDisableLock">
              {{ t('privacy.confirmDisableBtn') }}
            </el-button>
          </div>
        </Transition>
      </template>

      <template v-else>
        <div class="enable-form" data-testid="enable-pin-form">
          <el-input
            v-model="newPasscode"
            type="password"
            show-password
            maxlength="8"
            :placeholder="t('privacy.passcodePlaceholder')"
            @keyup.enter="handleEnableLock"
          />
          <div class="pin-len-dots" data-testid="pin-length-indicator" aria-hidden="true">
            <span
              v-for="idx in 8"
              :key="idx"
              class="pin-len-dot"
              :class="{
                filled: idx <= newPasscode.length,
                valid: newPasscode.length >= 4 && idx <= newPasscode.length,
                optional: idx > 4
              }"
            />
          </div>
          <el-input
            v-model="confirmPasscode"
            type="password"
            show-password
            maxlength="8"
            :placeholder="t('privacy.confirmPasscodePlaceholder')"
            @keyup.enter="handleEnableLock"
          />
          <el-select v-model="selectedTimeout" style="width: 100%">
            <el-option
              v-for="opt in AUTO_LOCK_OPTIONS"
              :key="opt.seconds"
              :label="timeoutLabel(opt.seconds)"
              :value="opt.seconds"
            />
          </el-select>
          <el-button type="primary" class="enable-btn" :loading="working" @click="handleEnableLock">
            {{ t('privacy.enableLockBtn') }}
          </el-button>
        </div>
      </template>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { InputInstance } from 'element-plus';
import { ElMessage } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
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
const showChangeForm = ref(false);
const showDisableForm = ref(false);
const working = ref(false);
const firstChangeInputRef = ref<InputInstance>();
const disableInputRef = ref<InputInstance>();

function resetInputs(): void {
  newPasscode.value = '';
  confirmPasscode.value = '';
  verifyPasscode.value = '';
  showChangeForm.value = false;
  showDisableForm.value = false;
}

function toggleChangeForm(): void {
  const next = !showChangeForm.value;
  resetInputs();
  showChangeForm.value = next;
  if (next) {
    void nextTick(() => {
      firstChangeInputRef.value?.focus?.();
    });
  }
}

function toggleDisableForm(): void {
  const next = !showDisableForm.value;
  resetInputs();
  showDisableForm.value = next;
  if (next) {
    void nextTick(() => {
      disableInputRef.value?.focus?.();
    });
  }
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

async function handleChangeLock(): Promise<void> {
  if (!verifyPasscode.value) {
    ElMessage.warning(t('privacy.enterCurrentPasscodeWarn'));
    return;
  }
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
    const ok = await unlockWithPasscode(verifyPasscode.value);
    if (!ok) {
      ElMessage.error(t('privacy.currentPasscodeWrong'));
      return;
    }
    await enableAppLock(newPasscode.value, settings.autoLockSeconds);
    resetInputs();
    ElMessage.success(t('privacy.lockChangedSuccess'));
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

.security-hero {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 14px;
  border-radius: @radius-lg;
  background-color: @verified-bg;
  border: 1px solid @glass-border;
}

.hero-shield {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 4px 12px @verified-glow;
}

.hero-note {
  font-size: 12.5px;
  line-height: 1.5;
  color: @text-secondary;
}

.setting-block {
  padding: 15px 16px;
  border: 1px solid @border-color;
  border-radius: @radius-lg;
  background-color: @bg-surface;
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
}

.block-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.block-copy {
  min-width: 0;
}

.block-title {
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
}

.block-desc {
  margin-top: 3px;
  font-size: 12px;
  color: @text-secondary;
  line-height: 1.45;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  background-color: @bg-subtle;
  color: @text-muted;
  flex-shrink: 0;

  &.active {
    background-color: @verified-bg;
    color: @verified-color;
  }
}

.timeout-row {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid @border-subtle;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.timeout-select {
  width: 210px;
}

.field-label {
  font-size: 13px;
  font-weight: 500;
  color: @text-secondary;
}

.lock-actions {
  margin-top: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sub-form {
  margin-top: 12px;
  display: flex;
  gap: 8px;
}

.enable-form {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid @border-subtle;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.enable-btn {
  width: 100%;
}

.pin-len-dots {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 2px 0;
}

.pin-len-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: @border-color;
  transition:
    background-color @dur-fast ease,
    transform @dur-fast @ease-spring,
    opacity @dur-fast ease;

  &.optional {
    opacity: 0.55;
  }

  &.filled {
    opacity: 1;
    background-color: @accent-color;
    transform: scale(1.16);
  }

  &.valid {
    background-color: @verified-color;
  }
}

@media (max-width: 767px) {
  .timeout-select {
    width: 100%;
  }

  .sub-form {
    flex-direction: column;
  }
}
</style>
