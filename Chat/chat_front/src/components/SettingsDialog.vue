<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('settings.title')"
    width="460px"
    @update:model-value="$emit('update:modelValue', $event)"
    @open="refreshStorage"
  >
    <section class="setting-section">
      <div class="section-label">{{ t('settings.themeLabel') }}</div>
      <el-radio-group :model-value="themeMode" @update:model-value="handleThemeChange">
        <el-radio-button value="light">{{ t('settings.themeLight') }}</el-radio-button>
        <el-radio-button value="dark">{{ t('settings.themeDark') }}</el-radio-button>
        <el-radio-button value="system">{{ t('settings.themeSystem') }}</el-radio-button>
      </el-radio-group>
    </section>

    <section class="setting-section">
      <div class="section-label">{{ t('settings.languageLabel') }}</div>
      <el-radio-group :model-value="currentLocale" @update:model-value="handleLocaleChange">
        <el-radio-button value="zh-CN">简体中文</el-radio-button>
        <el-radio-button value="en-US">English</el-radio-button>
      </el-radio-group>
    </section>

    <section class="setting-section storage-box">
      <div class="section-label">{{ t('settings.storageTitle') }}</div>
      <p class="storage-stat">
        {{
          t('settings.storageUsage', {
            usage: storageSummary.estimatedLabel,
            messages: storageSummary.messageCount,
            conversations: storageSummary.conversationCount
          })
        }}
      </p>
      <p class="storage-note">{{ t('settings.storageNote') }}</p>
      <el-button type="danger" plain :loading="clearing" @click="handleClearAll">
        {{ t('settings.clearAllBtn') }}
      </el-button>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useTheme, type ThemeMode } from '@/composables/useTheme';
import { setAppLocale, type AppLocale } from '@/i18n/index';
import {
  clearLocalMessagesAndMediaCache,
  inspectLocalStorageUsage,
  type LocalStorageSummary
} from '@/utils/storageManager';
import type { UserProfile } from '@/types/auth';
import { logger } from '@/utils/logger';

defineProps<{
  modelValue: boolean;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { t, locale } = useI18n();
const store = useStore();
const { themeMode, setThemeMode } = useTheme();

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);
const currentLocale = computed(() => locale.value as AppLocale);
const clearing = ref(false);

const storageSummary = reactive<LocalStorageSummary>({
  estimatedBytes: 0,
  estimatedLabel: '0 B',
  messageCount: 0,
  conversationCount: 0
});

async function refreshStorage(): Promise<void> {
  const res = await inspectLocalStorageUsage(currentUser.value?.id);
  storageSummary.estimatedBytes = res.estimatedBytes;
  storageSummary.estimatedLabel = res.estimatedLabel;
  storageSummary.messageCount = res.messageCount;
  storageSummary.conversationCount = res.conversationCount;
}

function handleThemeChange(val: string | number | boolean | undefined): void {
  if (val === 'light' || val === 'dark' || val === 'system') {
    setThemeMode(val as ThemeMode);
  }
}

function handleLocaleChange(val: string | number | boolean | undefined): void {
  if (val === 'zh-CN' || val === 'en-US') {
    setAppLocale(val);
  }
}

async function handleClearAll(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('settings.clearAllConfirm'), t('settings.clearAllTitle'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      type: 'warning'
    });
  } catch {
    return;
  }

  clearing.value = true;
  try {
    await clearLocalMessagesAndMediaCache(currentUser.value?.id);
    store.commit('SET_CONVERSATIONS', []);
    store.commit('SET_ACTIVE_PEER_ID', null);
    store.commit('CLEAR_ALL_MESSAGES');
    await refreshStorage();
    ElMessage.success(t('settings.clearAllSuccess'));
    logger.info('settings', 'clear_storage', '用户已一键清空本地聊天记录与媒体缓存');
  } finally {
    clearing.value = false;
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.setting-section {
  margin-bottom: 18px;
}

.section-label {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  margin-bottom: 8px;
}

.storage-box {
  padding: 14px;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  margin-bottom: 0;
}

.storage-stat {
  margin: 0 0 6px;
  font-size: 13px;
  color: @text-primary;
}

.storage-note {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
}
</style>
