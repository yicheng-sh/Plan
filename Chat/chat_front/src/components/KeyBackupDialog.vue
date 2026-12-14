<template>
  <el-dialog
    :model-value="modelValue"
    title="端对端密钥备份与恢复"
    width="460px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetForms"
  >
    <el-alert
      type="warning"
      :closable="false"
      show-icon
      class="backup-warning"
      title="重要提醒：Web 端清理浏览器缓存会丢失本地私钥与加密会话，服务端不保存私钥。建议定期使用强口令导出加密备份。"
    />

    <el-tabs v-model="activeTab" stretch>
      <el-tab-pane label="导出加密备份" name="export">
        <el-form label-position="top" @submit.prevent="handleExport">
          <el-form-item label="设置备份加密口令（至少 8 位）">
            <el-input
              v-model="exportPassphrase"
              type="password"
              show-password
              placeholder="仅用于本地 PBKDF2 + AES-256-GCM 加密"
            />
          </el-form-item>
          <el-form-item label="确认加密口令">
            <el-input
              v-model="exportConfirm"
              type="password"
              show-password
              placeholder="再次输入备份口令"
            />
          </el-form-item>
          <el-button type="primary" class="full-btn" :loading="working" @click="handleExport">
            加密并下载 .json 备份文件
          </el-button>
        </el-form>
      </el-tab-pane>

      <el-tab-pane label="导入恢复密钥" name="import">
        <el-form label-position="top" @submit.prevent="handleImport">
          <el-form-item label="选择加密备份文件（.json）">
            <input
              ref="fileInputRef"
              type="file"
              accept=".json,application/json"
              class="file-input"
              @change="handleFileChange"
            >
            <div v-if="selectedFileName" class="file-selected">已选择：{{ selectedFileName }}</div>
          </el-form-item>
          <el-form-item label="输入备份解密口令">
            <el-input
              v-model="importPassphrase"
              type="password"
              show-password
              placeholder="输入导出时设置的口令"
            />
          </el-form-item>
          <el-button type="primary" class="full-btn" :loading="working" @click="handleImport">
            解密并恢复本地密钥与会话
          </el-button>
        </el-form>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useStore } from 'vuex';
import { ElMessage } from 'element-plus';
import { getChatLocalDB } from '@/db/index';
import {
  exportEncryptedKeyBackup,
  importEncryptedKeyBackup
} from '@/crypto/keyBackup';
import type { UserProfile } from '@/types/auth';
import type { EncryptedKeyBackupFile } from '@/types/crypto';
import { logger } from '@/utils/logger';

defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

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
    ElMessage.warning('备份口令长度至少为 8 位');
    return;
  }
  if (exportPassphrase.value !== exportConfirm.value) {
    ElMessage.warning('两次输入的备份口令不一致');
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

    ElMessage.success('加密密钥备份已导出');
    logger.info('crypto', 'export_backup', '用户导出加密密钥备份成功', { user_id: me.id });
    emit('update:modelValue', false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '导出备份失败';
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
    ElMessage.warning('请先选择 .json 备份文件');
    return;
  }
  if (!importPassphrase.value) {
    ElMessage.warning('请输入解密口令');
    return;
  }

  working.value = true;
  try {
    const parsed = JSON.parse(selectedFileContent.value) as EncryptedKeyBackupFile;
    const db = getChatLocalDB(me.id);
    const result = await importEncryptedKeyBackup(db, me.id, parsed, importPassphrase.value);
    await store.dispatch('reloadCryptoAfterBackupImport');
    ElMessage.success(`密钥已恢复（恢复 ${result.sessionCount} 条加密会话）`);
    logger.info('crypto', 'import_backup', '用户导入密钥备份成功', {
      user_id: me.id,
      session_count: result.sessionCount
    });
    emit('update:modelValue', false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '导入恢复失败，请检查文件与口令';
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
