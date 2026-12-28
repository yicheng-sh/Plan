<template>
  <el-dialog
    :model-value="visible"
    :title="t('deviceConflict.title')"
    width="468px"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    :show-close="false"
  >
    <div class="conflict-hero" data-testid="device-key-conflict-dialog">
      <div class="conflict-shield">
        <ChatIcon name="shield-e2ee" :size="22" />
      </div>
      <div class="conflict-copy">
        <div class="conflict-headline">{{ t('deviceConflict.headline') }}</div>
        <p class="conflict-desc">{{ t('deviceConflict.desc') }}</p>
        <div v-if="fingerprint" class="conflict-fp">
          <span class="fp-label">{{ t('deviceConflict.serverKeyLabel') }}</span>
          <code class="fp-code">{{ fingerprint }}</code>
        </div>
      </div>
    </div>

    <div class="conflict-options">
      <!-- 选项 A（推荐）：导入加密备份 -->
      <button
        type="button"
        class="option-card recommended"
        data-testid="conflict-import-backup-btn"
        :disabled="overwriting"
        @click="$emit('open-import-backup')"
      >
        <span class="opt-badge">{{ t('deviceConflict.recommendedBadge') }}</span>
        <div class="opt-title-row">
          <ChatIcon name="upload" :size="17" />
          <span class="opt-title">{{ t('deviceConflict.importTitle') }}</span>
        </div>
        <p class="opt-sub">{{ t('deviceConflict.importDesc') }}</p>
      </button>

      <!-- 选项 B：作为新设备生成密钥并覆盖旧设备 -->
      <div class="option-card danger-card" :class="{ expanded: confirmOverwriteStep }">
        <button
          type="button"
          class="opt-toggle-btn"
          data-testid="conflict-overwrite-keys-btn"
          :disabled="overwriting"
          @click="confirmOverwriteStep = !confirmOverwriteStep"
        >
          <div class="opt-title-row">
            <ChatIcon name="key" :size="17" />
            <span class="opt-title">{{ t('deviceConflict.overwriteTitle') }}</span>
          </div>
          <p class="opt-sub">{{ t('deviceConflict.overwriteDesc') }}</p>
        </button>

        <Transition name="fold-panel">
          <div v-if="confirmOverwriteStep" class="overwrite-confirm-box">
            <p class="overwrite-warn">{{ t('deviceConflict.overwriteWarn') }}</p>
            <div class="overwrite-actions">
              <el-button size="small" :disabled="overwriting" @click="confirmOverwriteStep = false">
                {{ t('common.cancel') }}
              </el-button>
              <el-button
                type="danger"
                size="small"
                data-testid="conflict-confirm-overwrite-btn"
                :loading="overwriting"
                @click="handleConfirmOverwrite"
              >
                {{ t('deviceConflict.overwriteConfirmBtn') }}
              </el-button>
            </div>
          </div>
        </Transition>
      </div>
    </div>

    <template #footer>
      <div class="conflict-footer">
        <button
          type="button"
          class="safe-logout-link"
          data-testid="conflict-logout-btn"
          :disabled="overwriting"
          @click="handleSafeLogout"
        >
          <ChatIcon name="log-out" :size="14" />
          <span>{{ t('deviceConflict.logoutFirstBtn') }}</span>
        </button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { extractApiErrorMessage } from '@/api/http';

defineEmits<{
  (e: 'open-import-backup'): void;
}>();

const { t } = useI18n();
const store = useStore();
const router = useRouter();

const visible = computed(() => Boolean(store.state.deviceKeyConflictOpen));
const fingerprint = computed(() => String(store.state.deviceKeyConflictFingerprint || ''));
const confirmOverwriteStep = ref(false);
const overwriting = ref(false);

watch(visible, (open) => {
  if (!open) {
    confirmOverwriteStep.value = false;
  }
});

async function handleConfirmOverwrite(): Promise<void> {
  overwriting.value = true;
  try {
    await store.dispatch('confirmOverwriteDeviceKeys');
    ElMessage.success(t('deviceConflict.overwriteSuccess'));
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('common.operationFailed')));
  } finally {
    overwriting.value = false;
  }
}

async function handleSafeLogout(): Promise<void> {
  await store.dispatch('logout', { clearLocalRecords: false });
  await router.push({ name: 'login' });
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.conflict-hero {
  display: flex;
  align-items: flex-start;
  gap: 13px;
  padding: 14px 16px;
  margin-bottom: 14px;
  border-radius: @radius-lg;
  background: linear-gradient(135deg, @accent-soft 0%, @verified-bg 100%);
  border: 1px solid @glass-border;
}

.conflict-shield {
  width: 42px;
  height: 42px;
  border-radius: 13px;
  background: linear-gradient(135deg, #2b82e6 0%, #059669 100%);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(43, 130, 230, 0.25);
}

.conflict-copy {
  flex: 1;
  min-width: 0;
}

.conflict-headline {
  font-size: 14.5px;
  font-weight: 700;
  color: @text-primary;
}

.conflict-desc {
  margin: 5px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: @text-secondary;
}

.conflict-fp {
  margin-top: 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 8px;
  background-color: @bg-surface;
  border: 1px solid @border-subtle;
  font-size: 11.5px;
}

.fp-label {
  color: @text-muted;
}

.fp-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: @text-primary;
  font-weight: 600;
}

.conflict-options {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.option-card {
  position: relative;
  width: 100%;
  text-align: left;
  padding: 14px 16px;
  border-radius: @radius-lg;
  border: 1.5px solid @border-color;
  background-color: @bg-surface;
  transition:
    border-color @dur-fast ease,
    background-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &.recommended {
    cursor: pointer;
    border-color: rgba(16, 185, 129, 0.45);
    background-color: @verified-bg;

    &:hover:not(:disabled) {
      border-color: @verified-color;
      transform: translateY(-1px);
    }

    &:active:not(:disabled) {
      transform: scale(0.99);
    }
  }

  &.danger-card {
    padding: 0;
    overflow: hidden;

    &.expanded {
      border-color: rgba(220, 38, 38, 0.42);
    }
  }
}

.opt-toggle-btn {
  width: 100%;
  text-align: left;
  border: none;
  background: transparent;
  padding: 14px 16px;
  cursor: pointer;
  color: inherit;

  &:hover:not(:disabled) {
    background-color: @bg-subtle;
  }
}

.opt-badge {
  position: absolute;
  top: 12px;
  right: 14px;
  padding: 2px 8px;
  border-radius: 999px;
  background-color: @verified-color;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
}

.opt-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  color: @text-primary;
}

.opt-title {
  font-size: 13.5px;
  font-weight: 700;
}

.opt-sub {
  margin: 5px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
}

.overwrite-confirm-box {
  padding: 12px 16px 14px;
  border-top: 1px solid @border-subtle;
  background-color: @danger-soft;
}

.overwrite-warn {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.5;
  color: @danger-color;
  font-weight: 500;
}

.overwrite-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.conflict-footer {
  display: flex;
  justify-content: center;
}

.safe-logout-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  background: transparent;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 500;
  color: @text-secondary;
  cursor: pointer;
  transition: color @dur-fast ease, background-color @dur-fast ease;

  &:hover:not(:disabled) {
    color: @text-primary;
    background-color: @bg-subtle;
  }
}
</style>
