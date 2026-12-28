<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('settings.title')"
    width="480px"
    @update:model-value="$emit('update:modelValue', $event)"
    @open="handleDialogOpen"
  >
    <!-- 端对端安全健康体检卡（4 项设备级安全指标） -->
    <section class="setting-section security-panel" data-testid="security-overview-panel">
      <div class="section-head">
        <ChatIcon name="shield-verified" :size="17" class="verified-icon" />
        <span>{{ t('settings.securityPanelTitle') }}</span>
        <span class="security-score-pill">{{ securityHealthPercent }}%</span>
      </div>
      <div class="security-meter-track" aria-hidden="true">
        <span class="security-meter-fill" :style="{ width: `${securityHealthPercent}%` }" />
      </div>

      <div class="sec-row">
        <div class="sec-meta">
          <div class="sec-label">{{ t('settings.secKeyLabel') }}</div>
          <div class="sec-desc">
            {{ t('settings.secKeyLocalOnly') }} · {{ prekeyStatusText }}
          </div>
        </div>
        <span class="sec-ok-dot">
          <ChatIcon name="shield-verified" :size="14" />
        </span>
      </div>

      <div class="sec-row">
        <div class="sec-meta">
          <div class="sec-label">{{ t('settings.secBackupLabel') }}</div>
          <div class="sec-desc" :class="{ 'is-amber': backupNeedsAttention }">
            {{
              lastBackupLabel
                ? backupIsStale
                  ? t('settings.secKeyBackupStale', { time: lastBackupLabel })
                  : t('settings.secKeyLastBackup', { time: lastBackupLabel })
                : t('settings.secKeyNeverBackup')
            }}
          </div>
        </div>
        <button
          v-if="backupNeedsAttention"
          type="button"
          class="sec-pill-btn amber"
          data-testid="security-backup-cta"
          @click="$emit('open-backup')"
        >
          {{ t('settings.secKeyGoBackup') }}
        </button>
        <span v-else class="sec-ok-dot">
          <ChatIcon name="check" :size="13" :stroke-width="2.4" />
        </span>
      </div>

      <div class="sec-row">
        <div class="sec-meta">
          <div class="sec-label">{{ t('settings.secVerifiedContactsLabel') }}</div>
          <div class="sec-desc">
            {{
              t('settings.secVerifiedContactsDesc', {
                verified: verifiedContactsCount,
                total: totalContactsCount
              })
            }}
          </div>
        </div>
        <span
          class="sec-count-badge"
          :class="{ active: totalContactsCount > 0 && verifiedContactsCount === totalContactsCount }"
        >
          {{ verifiedContactsCount }} / {{ totalContactsCount }}
        </span>
      </div>

      <div class="sec-row">
        <div class="sec-meta">
          <div class="sec-label">{{ t('settings.secStorageHealthLabel') }}</div>
          <div class="sec-desc">
            {{
              t('settings.secStorageHealthDesc', {
                usage: storageSummary.estimatedLabel,
                messages: storageSummary.messageCount
              })
            }}
          </div>
        </div>
        <button
          type="button"
          class="sec-pill-btn subtle"
          data-testid="clear-media-cache-btn"
          @click="handleClearMediaCache"
        >
          {{ t('settings.clearMediaCacheBtn') }}
        </button>
      </div>
    </section>

    <section class="setting-section appearance-box" data-testid="appearance-settings-card">
      <div class="appearance-row">
        <span class="appearance-label">{{ t('settings.themeLabel') }}</span>
        <el-radio-group :model-value="themeMode" @update:model-value="handleThemeChange">
          <el-radio-button value="light">{{ t('settings.themeLight') }}</el-radio-button>
          <el-radio-button value="dark">{{ t('settings.themeDark') }}</el-radio-button>
          <el-radio-button value="system">{{ t('settings.themeSystem') }}</el-radio-button>
        </el-radio-group>
      </div>

      <div class="appearance-row">
        <span class="appearance-label">{{ t('settings.languageLabel') }}</span>
        <el-radio-group :model-value="currentLocale" @update:model-value="handleLocaleChange">
          <el-radio-button value="zh-CN">简体中文</el-radio-button>
          <el-radio-button value="en-US">English</el-radio-button>
        </el-radio-group>
      </div>

      <div class="appearance-row">
        <span class="appearance-label">{{ t('settings.fontScaleLabel') }}</span>
        <el-radio-group
          :model-value="fontScale"
          data-testid="font-scale-radio-group"
          @update:model-value="handleFontScaleChange"
        >
          <el-radio-button value="sm">{{ t('settings.fontScaleSm') }}</el-radio-button>
          <el-radio-button value="md">{{ t('settings.fontScaleMd') }}</el-radio-button>
          <el-radio-button value="lg">{{ t('settings.fontScaleLg') }}</el-radio-button>
        </el-radio-group>
      </div>
    </section>

    <section class="setting-section notify-box">
      <div class="section-label">{{ t('settings.notificationsTitle') }}</div>
      <div class="toggle-row">
        <div class="toggle-meta">
          <div class="toggle-title">{{ t('settings.cryptoMotionTitle') }}</div>
          <div class="toggle-desc">{{ t('settings.cryptoMotionDesc') }}</div>
        </div>
        <el-switch
          :model-value="cryptoMotionEnabled"
          data-testid="crypto-motion-switch"
          @update:model-value="handleToggleCryptoMotion"
        />
      </div>
      <div class="toggle-row">
        <div class="toggle-meta">
          <div class="toggle-title">{{ t('settings.desktopNotifyLabel') }}</div>
          <div class="toggle-desc">{{ t('settings.desktopNotifyDesc') }}</div>
        </div>
        <el-switch
          :model-value="notifySettings.desktopEnabled"
          @update:model-value="handleToggleDesktopNotify"
        />
      </div>
      <div class="toggle-row">
        <div class="toggle-meta">
          <div class="toggle-title">{{ t('settings.webPushWakeupLabel') }}</div>
          <div class="toggle-desc">{{ t('settings.webPushWakeupDesc') }}</div>
        </div>
        <el-switch
          :model-value="webPushEnabled"
          :loading="webPushBusy"
          data-testid="web-push-wakeup-switch"
          @update:model-value="handleToggleWebPush"
        />
      </div>
      <div class="toggle-row">
        <div class="toggle-meta">
          <div class="toggle-title">{{ t('settings.soundNotifyLabel') }}</div>
          <div class="toggle-desc">{{ t('settings.soundNotifyDesc') }}</div>
        </div>
        <el-switch
          :model-value="notifySettings.soundEnabled"
          @update:model-value="handleToggleSoundNotify"
        />
      </div>
    </section>

    <section class="setting-section storage-box">
      <div class="section-label">{{ t('settings.storageTitle') }}</div>
      <div class="storage-stat-bar">
        {{
          t('settings.storageUsage', {
            usage: storageSummary.estimatedLabel,
            messages: storageSummary.messageCount,
            conversations: storageSummary.conversationCount
          })
        }}
      </div>
      <p class="storage-note">{{ t('settings.storageNote') }}</p>

      <input
        ref="historyFileInputRef"
        type="file"
        accept=".json,application/json"
        class="hidden-file-input"
        @change="handleHistoryFilePicked"
      >

      <div class="history-backup-actions">
        <el-button
          size="small"
          type="primary"
          plain
          class="history-action-btn"
          data-testid="export-history-btn"
          :loading="historyExporting"
          @click="handleExportHistory"
        >
          <ChatIcon name="download" :size="14" />
          <span class="btn-gap">{{ t('settings.historyExportBtn') }}</span>
        </el-button>
        <el-button
          size="small"
          class="history-action-btn"
          data-testid="import-history-btn"
          :loading="historyImporting"
          @click="historyFileInputRef?.click()"
        >
          <ChatIcon name="upload" :size="14" />
          <span class="btn-gap">{{ t('settings.historyImportBtn') }}</span>
        </el-button>
      </div>

      <div class="storage-danger-zone">
        <el-button
          type="danger"
          plain
          class="clear-all-btn"
          :loading="clearing"
          @click="handleClearAll"
        >
          {{ t('settings.clearAllBtn') }}
        </el-button>
      </div>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { useTheme, type ThemeMode } from '@/composables/useTheme';
import { useFontScale, type ChatFontScale } from '@/composables/useFontScale';
import { setAppLocale, type AppLocale } from '@/i18n/index';
import { fetchPreKeyCount } from '@/api/keys';
import { getChatLocalDB } from '@/db/index';
import {
  exportEncryptedHistoryBackup,
  formatHistoryBackupFilename,
  importEncryptedHistoryBackup,
  type EncryptedHistoryBackupFile
} from '@/crypto/historyBackup';
import {
  clearLocalMessagesAndMediaCache,
  inspectLocalStorageUsage,
  type LocalStorageSummary
} from '@/utils/storageManager';
import { revokeAllMediaObjectUrls } from '@/utils/mediaUrlRegistry';
import type { ContactItem, LocalConversation } from '@/types/contact';
import {
  loadNotificationSettings,
  requestDesktopNotificationPermission,
  saveNotificationSettings,
  type NotificationSettings
} from '@/utils/notification';
import {
  disableZeroKnowledgeWebPush,
  enableZeroKnowledgeWebPush,
  loadWebPushPreference
} from '@/utils/webPush';
import {
  getLastKeyBackupAt,
  loadCryptoMotionEnabled,
  saveCryptoMotionEnabled
} from '@/utils/visualTrust';
import type { UserProfile } from '@/types/auth';
import { logger } from '@/utils/logger';

defineProps<{
  modelValue: boolean;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'open-backup'): void;
}>();

const { t, locale } = useI18n();
const store = useStore();
const { themeMode, setThemeMode } = useTheme();
const { fontScale, setFontScale } = useFontScale();

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);
const currentLocale = computed(() => locale.value as AppLocale);
const clearing = ref(false);
const historyExporting = ref(false);
const historyImporting = ref(false);
const historyFileInputRef = ref<HTMLInputElement | null>(null);

const notifySettings = reactive<NotificationSettings>(loadNotificationSettings());
const webPushEnabled = ref<boolean>(loadWebPushPreference(currentUser.value?.id));
const webPushBusy = ref<boolean>(false);
const cryptoMotionEnabled = ref<boolean>(loadCryptoMotionEnabled());
const lastBackupAt = ref<number | null>(null);
const prekeyCount = ref<number | null>(null);
const prekeyLoading = ref(false);

const storageSummary = reactive<LocalStorageSummary>({
  estimatedBytes: 0,
  estimatedLabel: '0 B',
  messageCount: 0,
  conversationCount: 0
});

const BACKUP_STALE_MS = 30 * 24 * 60 * 60 * 1000;

const lastBackupLabel = computed(() => {
  if (!lastBackupAt.value) return '';
  const d = new Date(lastBackupAt.value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
});

const backupIsStale = computed(() => {
  if (!lastBackupAt.value) return false;
  return Date.now() - lastBackupAt.value > BACKUP_STALE_MS;
});

const backupNeedsAttention = computed(() => !lastBackupAt.value || backupIsStale.value);

const totalContactsCount = computed(() => (store.state.contacts as ContactItem[]).length);

const verifiedContactsCount = computed(() => {
  const meId = currentUser.value?.id;
  const contacts = store.state.contacts as ContactItem[];
  const contactIds = new Set(contacts.map((c) => c.peer_id));
  const convs = store.state.conversations as LocalConversation[];
  return convs.filter(
    (c) => c.peerId !== meId && contactIds.has(c.peerId) && Boolean(c.safetyVerifiedDigits)
  ).length;
});

const securityHealthPercent = computed(() => {
  let score = 50; // Base E2EE + local Signal keys active
  if (!backupNeedsAttention.value) score += 30;
  if (totalContactsCount.value === 0 || verifiedContactsCount.value === totalContactsCount.value) {
    score += 20;
  } else if (verifiedContactsCount.value > 0) {
    score += Math.round((verifiedContactsCount.value / totalContactsCount.value) * 20);
  }
  return Math.min(100, score);
});

function handleClearMediaCache(): void {
  revokeAllMediaObjectUrls();
  ElMessage.success(t('settings.clearMediaCacheSuccess'));
}

const prekeyStatusText = computed(() => {
  if (prekeyLoading.value) return t('settings.secPrekeyLoading');
  if (prekeyCount.value === null) return t('settings.secPrekeyUnavailable');
  return t('settings.secPrekeyStatus', { count: prekeyCount.value });
});

async function refreshSecurityOverview(): Promise<void> {
  const me = currentUser.value;
  lastBackupAt.value = me ? getLastKeyBackupAt(me.id) : null;
  prekeyLoading.value = true;
  try {
    const res = await fetchPreKeyCount();
    prekeyCount.value = res.remaining_count;
  } catch (err) {
    prekeyCount.value = null;
    logger.warn('settings', 'prekey_count', '获取一次性预密钥数量失败', undefined, err);
  } finally {
    prekeyLoading.value = false;
  }
}

async function handleDialogOpen(): Promise<void> {
  const loaded = loadNotificationSettings();
  notifySettings.desktopEnabled = loaded.desktopEnabled;
  notifySettings.soundEnabled = loaded.soundEnabled;
  webPushEnabled.value = loadWebPushPreference(currentUser.value?.id);
  cryptoMotionEnabled.value = loadCryptoMotionEnabled();
  await Promise.all([refreshStorage(), refreshSecurityOverview()]);
}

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

function handleFontScaleChange(val: string | number | boolean | undefined): void {
  if (val === 'sm' || val === 'md' || val === 'lg') {
    setFontScale(val as ChatFontScale);
  }
}

function handleToggleCryptoMotion(val: string | number | boolean): void {
  const next = Boolean(val);
  cryptoMotionEnabled.value = next;
  saveCryptoMotionEnabled(next);
}

async function handleToggleDesktopNotify(val: string | number | boolean): Promise<void> {
  const enable = Boolean(val);
  if (enable) {
    const perm = await requestDesktopNotificationPermission();
    if (perm === 'unsupported') {
      ElMessage.warning(t('settings.notifyUnsupported'));
      notifySettings.desktopEnabled = false;
      saveNotificationSettings(notifySettings);
      return;
    }
    if (perm !== 'granted') {
      ElMessage.warning(t('settings.notifyPermissionDenied'));
      notifySettings.desktopEnabled = false;
      saveNotificationSettings(notifySettings);
      return;
    }
  }
  notifySettings.desktopEnabled = enable;
  saveNotificationSettings(notifySettings);
}

function handleToggleSoundNotify(val: string | number | boolean): void {
  notifySettings.soundEnabled = Boolean(val);
  saveNotificationSettings(notifySettings);
}

async function handleToggleWebPush(val: string | number | boolean): Promise<void> {
  if (webPushBusy.value) return;
  const enable = Boolean(val);
  const uid = currentUser.value?.id;
  webPushBusy.value = true;
  try {
    if (enable) {
      const res = await enableZeroKnowledgeWebPush(uid);
      if (!res.ok) {
        webPushEnabled.value = false;
        if (res.reason === 'unsupported') {
          ElMessage.warning(t('settings.webPushUnsupported'));
        } else if (res.reason === 'denied') {
          ElMessage.warning(t('settings.notifyPermissionDenied'));
        } else if (res.reason === 'server_disabled') {
          ElMessage.warning(t('settings.webPushServerDisabled'));
        } else {
          ElMessage.error(t('settings.webPushEnableFailed'));
        }
        return;
      }
      webPushEnabled.value = true;
      ElMessage.success(t('settings.webPushEnableSuccess'));
    } else {
      await disableZeroKnowledgeWebPush(uid);
      webPushEnabled.value = false;
    }
  } finally {
    webPushBusy.value = false;
  }
}

async function handleExportHistory(): Promise<void> {
  const me = currentUser.value;
  if (!me || historyExporting.value) return;

  let passphrase = '';
  try {
    const promptRes = await ElMessageBox.prompt(
      t('settings.historyExportPromptMsg'),
      t('settings.historyExportPromptTitle'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        inputType: 'password',
        inputPlaceholder: t('settings.historyPassphrasePlaceholder'),
        inputValidator: (val: string) =>
          val && val.length >= 8 ? true : t('backup.passphraseMinWarn')
      }
    );
    passphrase = promptRes.value;
  } catch {
    return;
  }

  historyExporting.value = true;
  try {
    const db = getChatLocalDB(me.id);
    const result = await exportEncryptedHistoryBackup(db, me.id, passphrase);
    const blob = new Blob([JSON.stringify(result.backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = formatHistoryBackupFilename();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    ElMessage.success(
      t('settings.historyExportSuccess', {
        messages: result.exportedMessages,
        conversations: result.exportedConversations
      })
    );
    logger.info('settings', 'export_history', '已加密导出本地聊天记录备份', {
      user_id: me.id,
      exported_messages: result.exportedMessages,
      excluded_messages: result.excludedMessages
    });
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : t('settings.historyExportFailed'));
    logger.warn('settings', 'export_history', '导出加密聊天记录失败', { user_id: me.id }, err);
  } finally {
    historyExporting.value = false;
  }
}

async function handleHistoryFilePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const me = currentUser.value;
  if (!file || !me) return;

  let rawText = '';
  try {
    rawText = await file.text();
  } catch {
    ElMessage.error(t('settings.historyImportFailed'));
    return;
  }

  let passphrase = '';
  try {
    const promptRes = await ElMessageBox.prompt(
      t('settings.historyImportPromptMsg'),
      t('settings.historyImportPromptTitle'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        inputType: 'password',
        inputPlaceholder: t('settings.historyPassphrasePlaceholder')
      }
    );
    passphrase = promptRes.value;
  } catch {
    return;
  }

  historyImporting.value = true;
  try {
    const parsed = JSON.parse(rawText) as EncryptedHistoryBackupFile;
    const db = getChatLocalDB(me.id);
    const res = await importEncryptedHistoryBackup(db, me.id, parsed, passphrase);
    await store.dispatch('reloadAfterHistoryImport');
    await refreshStorage();
    ElMessage.success(
      t('settings.historyImportSuccess', {
        restored: res.restoredMessages,
        skipped: res.skippedMessages
      })
    );
    logger.info('settings', 'import_history', '已导入并合并加密聊天记录备份', {
      user_id: me.id,
      restored_messages: res.restoredMessages,
      skipped_messages: res.skippedMessages
    });
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : t('settings.historyImportFailed'));
    logger.warn('settings', 'import_history', '导入加密聊天记录失败', { user_id: me.id }, err);
  } finally {
    historyImporting.value = false;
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
  margin-bottom: 16px;
}

.section-label {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  margin-bottom: 8px;
}

.security-panel {
  padding: 14px 16px;
  border-radius: @radius-lg;
  background: linear-gradient(135deg, @verified-bg 0%, rgba(16, 185, 129, 0.05) 100%);
  border: 1px solid @glass-border;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  margin-bottom: 8px;
}

.security-score-pill {
  margin-left: auto;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: @verified-color;
  background-color: @bg-surface;
  border: 1px solid @glass-border;
  padding: 1px 7px;
  border-radius: 999px;
}

.security-meter-track {
  height: 4px;
  width: 100%;
  border-radius: 999px;
  background-color: rgba(16, 185, 129, 0.14);
  overflow: hidden;
  margin-bottom: 8px;
}

.security-meter-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #10b981 0%, #34d399 100%);
  transition: width 380ms @ease-out-expo;
}

.verified-icon {
  color: @verified-color;
}

.sec-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;

  & + & {
    border-top: 1px solid @glass-border;
  }
}

.sec-meta {
  min-width: 0;
}

.sec-label {
  font-size: 12.5px;
  font-weight: 600;
  color: @text-primary;
}

.sec-desc {
  font-size: 11.5px;
  color: @text-secondary;
  margin-top: 2px;

  &.is-amber {
    color: @burn-color;
    font-weight: 500;
  }
}

.sec-ok-dot {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background-color: @verified-color;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sec-count-badge {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background-color: @bg-subtle;
  color: @text-secondary;
  border: 1px solid @border-color;
  flex-shrink: 0;

  &.active {
    background-color: @verified-bg;
    color: @verified-color;
    border-color: rgba(16, 185, 129, 0.25);
  }
}

.sec-pill-btn {
  border: 1px solid @verified-color;
  background-color: @bg-surface;
  color: @verified-color;
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    border-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    background-color: @verified-color;
    color: #ffffff;
  }

  &:active:not(:disabled) {
    transform: scale(0.96);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.amber {
    border-color: @burn-color;
    background-color: @burn-bg;
    color: @burn-color;

    &:hover {
      background-color: @burn-color;
      color: #ffffff;
    }
  }

  &.subtle {
    border-color: @border-color;
    background-color: @bg-surface;
    color: @text-secondary;

    &:hover {
      border-color: @accent-color;
      background-color: @accent-soft;
      color: @accent-color;
    }
  }
}

.appearance-box {
  padding: 10px 16px;
  border: 1px solid @border-color;
  border-radius: @radius-lg;
  background-color: @bg-surface;
}

.appearance-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 0;

  & + & {
    border-top: 1px solid @border-subtle;
    margin-top: 4px;
    padding-top: 10px;
  }
}

.appearance-label {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  flex-shrink: 0;
}

.notify-box {
  padding: 14px 16px;
  border: 1px solid @border-color;
  border-radius: @radius-lg;
  background-color: @bg-surface;
}

.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 0;

  & + & {
    border-top: 1px solid @border-subtle;
    margin-top: 4px;
    padding-top: 10px;
  }
}

.toggle-meta {
  min-width: 0;
}

.toggle-title {
  font-size: 13px;
  font-weight: 500;
  color: @text-primary;
}

.toggle-desc {
  font-size: 11.5px;
  line-height: 1.45;
  color: @text-secondary;
  margin-top: 2px;
}

.storage-box {
  padding: 15px 16px;
  border: 1px solid @border-color;
  border-radius: @radius-lg;
  background-color: @bg-surface;
  margin-bottom: 0;
}

.storage-stat-bar {
  margin: 0 0 8px;
  padding: 8px 12px;
  border-radius: 11px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: @text-primary;
}

.storage-note {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
}

.hidden-file-input {
  display: none;
}

.history-backup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.history-action-btn {
  flex: 1 1 160px;
  margin-left: 0 !important;
}

.storage-danger-zone {
  padding-top: 12px;
  border-top: 1px solid @border-subtle;
}

.clear-all-btn {
  width: 100%;
}

.btn-gap {
  margin-left: 5px;
}

@media (max-width: 520px) {
  .appearance-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
}

@media (max-width: 767px) {
  .setting-section {
    :deep(.el-radio-group) {
      flex-wrap: wrap;
      gap: 4px;
    }

    :deep(.el-radio-button__inner) {
      padding: 6px 11px !important;
    }
  }
}
</style>
