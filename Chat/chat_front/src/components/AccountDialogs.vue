<template>
  <!-- 编辑个人资料 -->
  <el-dialog v-model="profileVisible" :title="t('account.profileTitle')" width="440px">
    <el-form ref="profileFormRef" :model="profileForm" :rules="profileRules" label-position="top">
      <el-form-item :label="t('account.nickname')" prop="nickname">
        <el-input v-model="profileForm.nickname" maxlength="64" show-word-limit />
      </el-form-item>
      <el-form-item :label="t('account.bio')" prop="bio">
        <el-input
          v-model="profileForm.bio"
          type="textarea"
          :rows="3"
          maxlength="120"
          show-word-limit
          :placeholder="t('account.bioPlaceholder')"
        />
      </el-form-item>
      <el-form-item :label="t('account.avatarUrl')" prop="avatar_url">
        <el-input v-model="profileForm.avatar_url" maxlength="255" placeholder="https://..." />
      </el-form-item>
      <el-form-item :label="t('account.privacySwitches')">
        <div class="privacy-switches">
          <el-switch v-model="profileForm.hide_online" :active-text="t('account.hideOnline')" />
          <el-switch v-model="profileForm.hide_read_receipt" :active-text="t('account.hideReadReceipt')" />
        </div>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="profileVisible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="savingProfile" @click="handleSaveProfile">{{ t('common.save') }}</el-button>
    </template>
  </el-dialog>

  <!-- 修改密码 -->
  <el-dialog v-model="passwordVisible" :title="t('account.changePwdTitle')" width="420px">
    <el-form ref="passwordFormRef" :model="passwordForm" :rules="passwordRules" label-position="top">
      <el-form-item :label="t('account.oldPwd')" prop="old_password">
        <el-input v-model="passwordForm.old_password" type="password" show-password />
      </el-form-item>
      <el-form-item :label="t('account.newPwd')" prop="new_password">
        <el-input v-model="passwordForm.new_password" type="password" show-password />
      </el-form-item>
      <el-form-item :label="t('account.confirmNewPwd')" prop="confirm_password">
        <el-input v-model="passwordForm.confirm_password" type="password" show-password />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="passwordVisible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="savingPassword" @click="handleChangePassword">
        {{ t('account.confirmChangePwd') }}
      </el-button>
    </template>
  </el-dialog>

  <!-- 安全退出 -->
  <el-dialog v-model="logoutVisible" :title="t('account.logoutTitle')" width="400px">
    <p class="logout-desc">{{ t('account.logoutDesc') }}</p>
    <el-checkbox v-model="clearLocalRecords">
      {{ t('account.clearLocalCheckbox') }}
    </el-checkbox>
    <template #footer>
      <el-button @click="logoutVisible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="danger" :loading="loggingOut" @click="handleLogout">
        {{ t('account.confirmLogout') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import type { FormInstance, FormRules } from 'element-plus';
import { ElMessage } from 'element-plus';
import { changePassword } from '@/api/auth';
import { extractApiErrorMessage } from '@/api/http';
import type { UserProfile } from '@/types/auth';
import { logger } from '@/utils/logger';

const { t } = useI18n();
const store = useStore();
const router = useRouter();

const user = computed(() => store.getters.currentUser as UserProfile | null);

const profileVisible = ref(false);
const passwordVisible = ref(false);
const logoutVisible = ref(false);

const savingProfile = ref(false);
const savingPassword = ref(false);
const loggingOut = ref(false);
const clearLocalRecords = ref(false);

const profileFormRef = ref<FormInstance>();
const passwordFormRef = ref<FormInstance>();

const profileForm = reactive({
  nickname: '',
  bio: '',
  avatar_url: '',
  hide_online: false,
  hide_read_receipt: false
});

const passwordForm = reactive({
  old_password: '',
  new_password: '',
  confirm_password: ''
});

const profileRules = computed<FormRules>(() => ({
  nickname: [
    { required: true, message: t('account.nicknameRequired'), trigger: 'blur' },
    { min: 1, max: 64, message: t('account.nicknameLength'), trigger: 'blur' }
  ],
  bio: [{ max: 120, message: t('account.bioMax'), trigger: 'blur' }]
}));

const passwordRules = computed<FormRules>(() => ({
  old_password: [{ required: true, message: t('account.oldPwdRequired'), trigger: 'blur' }],
  new_password: [
    { required: true, message: t('account.newPwdRequired'), trigger: 'blur' },
    { min: 8, message: t('account.newPwdMin'), trigger: 'blur' }
  ],
  confirm_password: [
    { required: true, message: t('account.confirmNewPwdRequired'), trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== passwordForm.new_password) {
          callback(new Error(t('account.confirmNewPwdMismatch')));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ]
}));

function openProfile(): void {
  profileForm.nickname = user.value?.nickname ?? '';
  profileForm.bio = user.value?.bio ?? '';
  profileForm.avatar_url = user.value?.avatar_url ?? '';
  profileForm.hide_online = user.value?.hide_online ?? false;
  profileForm.hide_read_receipt = user.value?.hide_read_receipt ?? false;
  profileVisible.value = true;
}

function openPassword(): void {
  passwordForm.old_password = '';
  passwordForm.new_password = '';
  passwordForm.confirm_password = '';
  passwordVisible.value = true;
}

function openLogout(): void {
  clearLocalRecords.value = false;
  logoutVisible.value = true;
}

async function handleSaveProfile(): Promise<void> {
  const ok = await profileFormRef.value?.validate().catch(() => false);
  if (!ok) return;

  savingProfile.value = true;
  try {
    await store.dispatch('updateProfile', {
      nickname: profileForm.nickname.trim(),
      bio: profileForm.bio.trim(),
      avatar_url: profileForm.avatar_url.trim(),
      hide_online: profileForm.hide_online,
      hide_read_receipt: profileForm.hide_read_receipt
    });
    ElMessage.success(t('account.profileUpdated'));
    profileVisible.value = false;
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('account.profileUpdateFailed')));
    logger.warn('account', 'update_profile', '更新个人资料失败', undefined, err);
  } finally {
    savingProfile.value = false;
  }
}

async function handleChangePassword(): Promise<void> {
  const ok = await passwordFormRef.value?.validate().catch(() => false);
  if (!ok) return;

  savingPassword.value = true;
  try {
    await changePassword({
      old_password: passwordForm.old_password,
      new_password: passwordForm.new_password
    });
    ElMessage.success(t('account.pwdChanged'));
    passwordVisible.value = false;
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('account.pwdChangeFailed')));
    logger.warn('account', 'change_password', '修改密码失败', undefined, err);
  } finally {
    savingPassword.value = false;
  }
}

async function handleLogout(): Promise<void> {
  loggingOut.value = true;
  try {
    await store.dispatch('logout', { clearLocalRecords: clearLocalRecords.value });
    logoutVisible.value = false;
    ElMessage.success(t('account.logoutSuccess'));
    await router.push({ name: 'login' });
  } finally {
    loggingOut.value = false;
  }
}

defineExpose({
  openProfile,
  openPassword,
  openLogout
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.privacy-switches {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.logout-desc {
  margin: 0 0 14px;
  font-size: 14px;
  color: @text-secondary;
  line-height: 1.6;
}
</style>
