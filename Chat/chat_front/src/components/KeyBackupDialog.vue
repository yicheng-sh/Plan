<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('backup.title')"
    width="460px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetForms"
  >
    <el-alert
      type="warning"
      :closable="false"
      show-icon
      class="backup-warning"
      :title="t('backup.warning')"
    />

    <el-tabs v-model="activeTab" stretch>
      <el-tab-pane :label="t('backup.exportTab')" name="export">
        <el-form label-position="top" @submit.prevent="handleExport">
          <el-form-item :label="t('backup.passphraseLabel')">
            <el-input
              v-model="exportPassphrase"
              type="password"
              show-password
              :placeholder="t('backup.passphrasePlaceholder')"
            />
          </el-form-item>
          <el-form-item :label="t('backup.confirmLabel')">
            <el-input
              v-model="exportConfirm"
              type="password"
              show-password
              :placeholder="t('backup.confirmPlaceholder')"
            />
          </el-form-item>
          <el-button type="primary" class="full-btn" :loading="working" @click="handleExport">
            {{ t('backup.exportBtn') }}
          </el-button>
        </el-form>
      </el-tab-pane>

      <el-tab-pane :label="t('backup.importTab')" name="import">
        <el-form label-position="top" @submit.prevent="handleImport">
          <el-form-item :label="t('backup.selectFileLabel')">
            <input
              ref="fileInputRef"
              type="file"
              accept=".json,application/json"
              class="file-input"
              @change="handleFileChange"
            >
            <div v-if="selectedFileName" class="file-selected">
              {{ t('backup.selectedFile', { name: selectedFileName }) }}
            </div>
          </el-form-item>
          <el-form-item :label="t('backup.decryptPassphraseLabel')">
            <el-input
              v-model="importPassphrase"
              type="password"
              show-password
              :placeholder="t('backup.decryptPassphrasePlaceholder')"
            />
          </el-form-item>
          <el-button type="primary" class="full-btn" :loading="working" @click="handleImport">
            {{ t('backup.importBtn') }}
          </el-button>
        </el-form>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { getChatLocalDB } from '@/db/index';
import {
  exportEncryptedKeyBackup,
  importEncryptedKeyBackup
} from '@/crypto/keyBackup';
import { recordLastKeyBackupAt } from '@/utils/visualTrust';
import type { UserProfile } from '@/types/auth';
import type { EncryptedKeyBackupFile } from '@/types/crypto';
import { logger } from '@/utils/logger';

defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { t } = useI18n();
const store = useStore();
const currentUser = computed(() => store.getters.currentUser as UserProfile | null);

const activeTab = ref<'export' | 'import'>('export');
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

.backup-warning {
  margin-bottom: 14px;
}

.full-btn {
  width: 100%;
  margin-top: 6px;
}

.file-input {
  width: 100%;
  font-size: 13px;
}

.file-selected {
  margin-top: 6px;
  font-size: 12px;
  color: @text-secondary;
}
</style>
