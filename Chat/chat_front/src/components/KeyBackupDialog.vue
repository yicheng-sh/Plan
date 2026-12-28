<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('backup.title')"
    width="470px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetForms"
  >
    <div class="backup-banner">
      <div class="banner-shield">
        <ChatIcon name="shield-e2ee" :size="19" />
      </div>
      <div class="banner-text">{{ t('backup.warning') }}</div>
    </div>

    <el-tabs v-model="activeTab" stretch>
      <el-tab-pane :label="t('backup.exportTab')" name="export">
        <div class="tg-card">
          <el-form label-position="top" @submit.prevent="handleExport">
            <el-form-item :label="t('backup.passphraseLabel')">
              <el-input
                v-model="exportPassphrase"
                type="password"
                show-password
                :placeholder="t('backup.passphrasePlaceholder')"
              />
            </el-form-item>
            <el-form-item :label="t('backup.confirmLabel')" class="last-item">
              <el-input
                v-model="exportConfirm"
                type="password"
                show-password
                :placeholder="t('backup.confirmPlaceholder')"
              />
            </el-form-item>
          </el-form>
        </div>
        <el-button type="primary" class="full-btn" :loading="working" @click="handleExport">
          <ChatIcon name="download" :size="15" />
          <span class="btn-gap">{{ t('backup.exportBtn') }}</span>
        </el-button>
      </el-tab-pane>

      <el-tab-pane :label="t('backup.importTab')" name="import">
        <div class="tg-card">
          <el-form label-position="top" @submit.prevent="handleImport">
            <el-form-item :label="t('backup.selectFileLabel')">
              <input
                ref="fileInputRef"
                type="file"
                accept=".json,application/json"
                class="hidden-file-input"
                @change="handleFileChange"
              >
              <button
                type="button"
                class="file-drop-btn"
                :class="{ 'has-file': Boolean(selectedFileName) }"
                @click="fileInputRef?.click()"
              >
                <span class="file-drop-icon">
                  <ChatIcon name="upload" :size="18" />
                </span>
                <span class="file-drop-copy">
                  <span class="file-drop-title">
                    {{ selectedFileName || t('backup.selectFileLabel') }}
                  </span>
                  <span class="file-drop-sub">.json</span>
                </span>
              </button>
            </el-form-item>
            <el-form-item :label="t('backup.decryptPassphraseLabel')" class="last-item">
              <el-input
                v-model="importPassphrase"
                type="password"
                show-password
                :placeholder="t('backup.decryptPassphrasePlaceholder')"
              />
            </el-form-item>
          </el-form>
        </div>
        <el-button type="primary" class="full-btn" :loading="working" @click="handleImport">
          <ChatIcon name="upload" :size="15" />
          <span class="btn-gap">{{ t('backup.importBtn') }}</span>
        </el-button>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { getChatLocalDB } from '@/db/index';
import {
  exportEncryptedKeyBackup,
  importEncryptedKeyBackup
} from '@/crypto/keyBackup';
import { recordLastKeyBackupAt } from '@/utils/visualTrust';
import type { UserProfile } from '@/types/auth';
import type { EncryptedKeyBackupFile } from '@/types/crypto';
import { logger } from '@/utils/logger';

const props = defineProps<{
  modelValue: boolean;
  initialTab?: 'export' | 'import';
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'imported'): void;
}>();

const { t } = useI18n();
const store = useStore();
const currentUser = computed(() => store.getters.currentUser as UserProfile | null);

const activeTab = ref<'export' | 'import'>(props.initialTab ?? 'export');

watch(
  () => props.modelValue,
  (open) => {
    if (open && props.initialTab) {
      activeTab.value = props.initialTab;
    }
  }
);
const exportPassphrase = ref('');
const exportConfirm = ref('');
const importPassphrase = ref('');
const selectedFileContent = ref('');
const selectedFileName = ref('');
const working = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

function resetForms(): void {
  exportPassphrase.value = '';
  exportConfirm.value = '';
  importPassphrase.value = '';
  selectedFileContent.value = '';
  selectedFileName.value = '';
  if (fileInputRef.value) {
    fileInputRef.value.value = '';
  }
}

function handleFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) {
    selectedFileName.value = '';
    selectedFileContent.value = '';
    return;
  }
  selectedFileName.value = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    selectedFileContent.value = typeof reader.result === 'string' ? reader.result : '';
  };
  reader.readAsText(file);
}

async function handleExport(): Promise<void> {
  const me = currentUser.value;
  if (!me) return;
  if (exportPassphrase.value.length < 8) {
    ElMessage.warning(t('backup.passphraseMinWarn'));
    return;
  }
  if (exportPassphrase.value !== exportConfirm.value) {
    ElMessage.warning(t('backup.passphraseMismatchWarn'));
    return;
  }

  working.value = true;
  try {
    const db = getChatLocalDB(me.id);
    const backup = await exportEncryptedKeyBackup(db, me.id, exportPassphrase.value);
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `cipherchat-keys-${me.username}-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    recordLastKeyBackupAt(me.id);
    ElMessage.success(t('backup.exportSuccess'));
    logger.info('crypto', 'export_backup', '用户导出加密密钥备份成功', { user_id: me.id });
    emit('update:modelValue', false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t('backup.exportFailed');
    ElMessage.error(msg);
    logger.warn('crypto', 'export_backup', '导出加密密钥备份失败', { user_id: me.id }, err);
  } finally {
    working.value = false;
  }
}

async function handleImport(): Promise<void> {
  const me = currentUser.value;
  if (!me) return;
  if (!selectedFileContent.value) {
    ElMessage.warning(t('backup.selectFileWarn'));
    return;
  }
  if (!importPassphrase.value) {
    ElMessage.warning(t('backup.enterPassphraseWarn'));
    return;
  }

  working.value = true;
  try {
    const parsed = JSON.parse(selectedFileContent.value) as EncryptedKeyBackupFile;
    const db = getChatLocalDB(me.id);
    const result = await importEncryptedKeyBackup(db, me.id, parsed, importPassphrase.value);
    await store.dispatch('reloadCryptoAfterBackupImport');
    ElMessage.success(t('backup.importSuccess', { count: result.sessionCount }));
    logger.info('crypto', 'import_backup', '用户导入密钥备份成功', {
      user_id: me.id,
      session_count: result.sessionCount
    });
    emit('imported');
    emit('update:modelValue', false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t('backup.importFailed');
    ElMessage.error(msg);
    logger.warn('crypto', 'import_backup', '导入加密密钥备份失败', { user_id: me.id }, err);
  } finally {
    working.value = false;
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.backup-banner {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 16px;
  border-radius: @radius-lg;
  background-color: @verified-bg;
  border: 1px solid @glass-border;
}

.banner-shield {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 4px 12px @verified-glow;
}

.banner-text {
  font-size: 12.5px;
  line-height: 1.5;
  color: @text-secondary;
}

.tg-card {
  padding: 14px 16px;
  border-radius: @radius-lg;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  margin-bottom: 14px;
}

.last-item {
  margin-bottom: 0 !important;
}

.hidden-file-input {
  display: none;
}

.file-drop-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1.5px dashed @border-color;
  border-radius: 14px;
  background-color: @bg-subtle;
  color: @text-primary;
  cursor: pointer;
  text-align: left;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    transform @dur-fast @ease-spring;

  &:hover {
    border-color: @accent-color;
    background-color: @accent-soft;
  }

  &:active {
    transform: scale(0.985);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.has-file {
    border-style: solid;
    border-color: @verified-color;
    background-color: @verified-bg;

    .file-drop-icon {
      background-color: @verified-color;
      color: #ffffff;
    }
  }
}

.file-drop-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background-color: @bg-surface;
  color: @accent-color;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.file-drop-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.file-drop-title {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-drop-sub {
  font-size: 11.5px;
  color: @text-muted;
}

.full-btn {
  width: 100%;
}

.btn-gap {
  margin-left: 6px;
}
</style>
