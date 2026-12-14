<template>
  <el-dialog
    :model-value="modelValue"
    title="隐私与防窥保护"
    width="460px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetInputs"
  >
    <el-alert
      type="info"
      :closable="false"
      show-icon
      class="security-note"
      title="安全边界说明：应用密码锁与后台模糊可有效防止旁观偷窥，但技术上无法阻止操作系统级截屏或外部设备拍照。"
    />

    <!-- 切出窗口自动模糊 -->
    <section class="setting-block">
      <div class="block-row">
        <div>
          <div class="block-title">切出窗口自动高斯模糊</div>
          <div class="block-desc">切换标签页或窗口失去焦点时立即施加模糊遮罩</div>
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
          <div class="block-title">本地应用密码锁</div>
          <div class="block-desc">
            {{ settings.lockEnabled ? '已启用（加盐哈希存储于本机）' : '设置 4–8 位解锁密码，支持无操作自动锁定' }}
          </div>
        </div>
        <el-tag :type="settings.lockEnabled ? 'success' : 'info'" size="small">
          {{ settings.lockEnabled ? '已开启' : '未开启' }}
        </el-tag>
      </div>

      <template v-if="settings.lockEnabled">
        <div class="timeout-row">
          <span class="field-label">自动锁定时间</span>
          <el-select
            :model-value="settings.autoLockSeconds"
            size="small"
            style="width: 210px"
            @update:model-value="handleTimeoutChange"
          >
            <el-option
              v-for="opt in AUTO_LOCK_OPTIONS"
              :key="opt.seconds"
              :label="opt.label"
              :value="opt.seconds"
            />
          </el-select>
        </div>

        <div class="lock-actions">
          <el-button size="small" type="primary" plain @click="handleLockNow">
            立即一键锁屏
          </el-button>
          <el-button size="small" type="danger" plain @click="showDisableForm = !showDisableForm">
            关闭密码锁
          </el-button>
        </div>

        <div v-if="showDisableForm" class="sub-form">
          <el-input
            v-model="verifyPasscode"
            type="password"
            show-password
            maxlength="8"
            placeholder="输入当前解锁密码以关闭"
            size="small"
          />
          <el-button size="small" type="danger" :loading="working" @click="handleDisableLock">
            确认关闭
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
            placeholder="输入 4–8 位应用解锁密码"
          />
          <el-input
            v-model="confirmPasscode"
            type="password"
            show-password
            maxlength="8"
            placeholder="再次确认解锁密码"
          />
          <el-select v-model="selectedTimeout" style="width: 100%">
            <el-option
              v-for="opt in AUTO_LOCK_OPTIONS"
              :key="opt.seconds"
              :label="opt.label"
              :value="opt.seconds"
            />
          </el-select>
          <el-button type="primary" :loading="working" @click="handleEnableLock">
            启用应用密码锁
          </el-button>
        </div>
      </template>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue';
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

function handleTimeoutChange(val: AutoLockTimeoutSeconds): void {
  updateAutoLockSeconds(val);
  ElMessage.success('自动锁定时间已更新');
}

async function handleEnableLock(): Promise<void> {
  if (!validatePasscodeFormat(newPasscode.value)) {
    ElMessage.warning('解锁密码长度需为 4–8 位');
    return;
  }
  if (newPasscode.value !== confirmPasscode.value) {
    ElMessage.warning('两次输入的密码不一致');
    return;
  }
  working.value = true;
  try {
    await enableAppLock(newPasscode.value, selectedTimeout.value);
    resetInputs();
    ElMessage.success('本地应用密码锁已启用');
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : '启用密码锁失败');
  } finally {
    working.value = false;
  }
}

async function handleDisableLock(): Promise<void> {
  if (!verifyPasscode.value) {
    ElMessage.warning('请输入当前解锁密码');
    return;
  }
  working.value = true;
  try {
    const ok = await unlockWithPasscode(verifyPasscode.value);
    if (!ok) {
      ElMessage.error('当前解锁密码错误');
      return;
    }
    disableAppLock();
    resetInputs();
    ElMessage.success('已关闭应用密码锁');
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
