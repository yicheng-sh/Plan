<template>
  <!-- 编辑个人资料 -->
  <el-dialog v-model="profileVisible" :title="t('account.profileTitle')" width="460px">
    <div class="profile-hero">
      <div class="hero-avatar-wrap">
        <img
          v-if="profileForm.avatar_url.trim() && !avatarBroken"
          :src="profileForm.avatar_url.trim()"
          alt="Avatar"
          class="hero-avatar-img"
          @error="avatarBroken = true"
        >
        <div v-else class="hero-avatar-fallback">{{ heroInitial }}</div>
        <span class="hero-e2ee-badge" aria-hidden="true">
          <ChatIcon name="shield-verified" :size="15" />
        </span>
      </div>
      <div class="hero-meta">
        <div class="hero-name">{{ profileForm.nickname.trim() || user?.username || '—' }}</div>
        <div class="hero-handle">@{{ user?.username || '—' }}</div>
        <div v-if="profileForm.bio.trim()" class="hero-bio">{{ profileForm.bio.trim() }}</div>
      </div>
    </div>

    <el-form ref="profileFormRef" :model="profileForm" :rules="profileRules" label-position="top" class="tg-form">
      <div class="tg-card">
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
            resize="none"
            :placeholder="t('account.bioPlaceholder')"
          />
        </el-form-item>
        <el-form-item :label="t('account.avatarUrl')" prop="avatar_url" class="last-item">
          <el-input
            v-model="profileForm.avatar_url"
            maxlength="255"
            placeholder="https://..."
            clearable
            @input="avatarBroken = false"
          />
        </el-form-item>
      </div>

      <div class="tg-card privacy-card">
        <div class="card-section-title">{{ t('account.privacySwitches') }}</div>
        <div class="switch-row">
          <div class="switch-meta">
            <span class="switch-title">{{ t('account.hideOnline') }}</span>
          </div>
          <el-switch v-model="profileForm.hide_online" />
        </div>
        <div class="switch-row">
          <div class="switch-meta">
            <span class="switch-title">{{ t('account.hideReadReceipt') }}</span>
          </div>
          <el-switch v-model="profileForm.hide_read_receipt" />
        </div>
      </div>
    </el-form>

    <template #footer>
      <el-button @click="profileVisible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="savingProfile" @click="handleSaveProfile">
        {{ t('common.save') }}
      </el-button>
    </template>
  </el-dialog>

  <!-- 修改密码 -->
  <el-dialog v-model="passwordVisible" :title="t('account.changePwdTitle')" width="430px">
    <div class="modal-banner">
      <div class="banner-icon emerald">
        <ChatIcon name="shield-e2ee" :size="20" />
      </div>
      <div class="banner-copy">
        <div class="banner-title">{{ t('account.changePwdTitle') }}</div>
        <div class="banner-sub">{{ t('account.newPwdMin') }}</div>
      </div>
    </div>

    <div class="tg-card">
      <el-form ref="passwordFormRef" :model="passwordForm" :rules="passwordRules" label-position="top">
        <el-form-item :label="t('account.oldPwd')" prop="old_password">
          <el-input v-model="passwordForm.old_password" type="password" show-password />
        </el-form-item>
        <el-form-item :label="t('account.newPwd')" prop="new_password">
          <el-input v-model="passwordForm.new_password" type="password" show-password />
        </el-form-item>
        <el-form-item :label="t('account.confirmNewPwd')" prop="confirm_password" class="last-item">
          <el-input v-model="passwordForm.confirm_password" type="password" show-password />
        </el-form-item>
      </el-form>
    </div>

    <template #footer>
      <el-button @click="passwordVisible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="savingPassword" @click="handleChangePassword">
        {{ t('account.confirmChangePwd') }}
      </el-button>
    </template>
  </el-dialog>

  <!-- 安全退出 -->
  <el-dialog v-model="logoutVisible" :title="t('account.logoutTitle')" width="410px">
    <div class="logout-hero">
      <div class="banner-icon danger">
        <ChatIcon name="log-out" :size="20" />
      </div>
      <p class="logout-desc">{{ t('account.logoutDesc') }}</p>
    </div>

    <div class="tg-card clear-row" @click="clearLocalRecords = !clearLocalRecords">
      <div class="clear-copy">{{ t('account.clearLocalCheckbox') }}</div>
      <el-switch v-model="clearLocalRecords" @click.stop />
    </div>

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
import ChatIcon from '@/components/ChatIcon.vue';
import { changePassword } from '@/api/auth';
import { extractApiErrorMessage } from '@/api/http';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import type { UserProfile } from '@/types/auth';
import { logger } from '@/utils/logger';

const { t } = useI18n();
const store = useStore();
const router = useRouter();
const { resetOnLogout } = usePrivacyGuard(false);

const user = computed(() => store.getters.currentUser as UserProfile | null);

const profileVisible = ref(false);
const passwordVisible = ref(false);
const logoutVisible = ref(false);

const savingProfile = ref(false);
const savingPassword = ref(false);
const loggingOut = ref(false);
const clearLocalRecords = ref(false);
const avatarBroken = ref(false);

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

const heroInitial = computed(() => {
  const src = profileForm.nickname.trim() || user.value?.username || '?';
  return src.slice(0, 1).toUpperCase();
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
  avatarBroken.value = false;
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
    resetOnLogout();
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

.profile-hero {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  margin-bottom: 14px;
  border-radius: @radius-lg;
  background: linear-gradient(135deg, @accent-soft 0%, @verified-bg 100%);
  border: 1px solid @glass-border;
}

.hero-avatar-wrap {
  position: relative;
  width: 58px;
  height: 58px;
  flex-shrink: 0;
}

.hero-avatar-img,
.hero-avatar-fallback {
  width: 58px;
  height: 58px;
  border-radius: 50%;
  object-fit: cover;
}

.hero-avatar-fallback {
  background: linear-gradient(135deg, #2b82e6 0%, #10b981 100%);
  color: #ffffff;
  font-size: 22px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 6px 16px rgba(43, 130, 230, 0.28);
}

.hero-e2ee-badge {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: @bg-surface;
  color: @verified-color;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.16);
}

.hero-meta {
  min-width: 0;
  flex: 1;
}

.hero-name {
  font-size: 16px;
  font-weight: 700;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hero-handle {
  margin-top: 2px;
  font-size: 12.5px;
  color: @text-secondary;
  font-weight: 500;
}

.hero-bio {
  margin-top: 4px;
  font-size: 12px;
  color: @text-muted;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tg-card {
  padding: 14px 16px;
  border-radius: @radius-lg;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
}

.last-item {
  margin-bottom: 0 !important;
}

.card-section-title {
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: @text-muted;
  margin-bottom: 10px;
}

.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;

  & + & {
    border-top: 1px solid @border-subtle;
  }
}

.switch-title {
  font-size: 13.5px;
  font-weight: 500;
  color: @text-primary;
}

.modal-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 14px;
  border-radius: @radius-lg;
  background-color: @verified-bg;
  border: 1px solid @glass-border;
}

.banner-icon {
  width: 40px;
  height: 40px;
  border-radius: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  &.emerald {
    background: linear-gradient(135deg, #10b981 0%, #059669 100%);
    color: #ffffff;
    box-shadow: 0 4px 12px @verified-glow;
  }

  &.danger {
    background: @danger-soft;
    color: @danger-color;
  }
}

.banner-title {
  font-size: 14px;
  font-weight: 700;
  color: @text-primary;
}

.banner-sub {
  margin-top: 2px;
  font-size: 12px;
  color: @text-secondary;
}

.logout-hero {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
}

.logout-desc {
  margin: 2px 0 0;
  font-size: 13.5px;
  color: @text-secondary;
  line-height: 1.55;
}

.clear-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  transition: background-color 0.14s ease;

  &:hover {
    background-color: @bg-subtle;
  }
}

.clear-copy {
  font-size: 13px;
  font-weight: 500;
  color: @text-primary;
  line-height: 1.45;
}
</style>
