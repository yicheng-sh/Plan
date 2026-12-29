<template>
  <!-- 编辑个人资料 -->
  <el-dialog v-model="profileVisible" :title="t('account.profileTitle')" width="460px">
    <div class="profile-hero">
      <div class="hero-avatar-wrap">
        <button
          type="button"
          class="hero-avatar-trigger"
          data-testid="avatar-upload-trigger"
          :disabled="uploadingAvatar"
          :title="t('account.uploadAvatarTip')"
          :aria-label="t('account.changeAvatar')"
          @click="triggerAvatarPicker"
        >
          <UserAvatar
            :src="profileForm.avatar_url"
            :name="profileForm.nickname.trim() || user?.username"
            :seed="user?.id"
            :size="64"
          />
          <span class="hero-camera-overlay" :class="{ 'is-uploading': uploadingAvatar }">
            <span v-if="uploadingAvatar" class="avatar-spinner" aria-hidden="true" />
            <ChatIcon v-else name="camera" :size="20" />
          </span>
        </button>
        <input
          ref="avatarFileInputRef"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          class="sr-only-input"
          data-testid="avatar-file-input"
          @change="handleAvatarFileChange"
        >
        <span class="hero-e2ee-badge" aria-hidden="true">
          <ChatIcon name="shield-verified" :size="15" />
        </span>
      </div>
      <div class="hero-meta">
        <div class="hero-name">{{ profileForm.nickname.trim() || user?.username || '—' }}</div>
        <div class="hero-handle">@{{ user?.username || '—' }}</div>
        <div v-if="profileForm.bio.trim()" class="hero-bio">{{ profileForm.bio.trim() }}</div>
        <div class="hero-avatar-actions">
          <button
            type="button"
            class="hero-text-action primary"
            :disabled="uploadingAvatar"
            @click="triggerAvatarPicker"
          >
            {{ t('account.changeAvatar') }}
          </button>
          <button
            v-if="profileForm.avatar_url.trim()"
            type="button"
            class="hero-text-action danger"
            data-testid="avatar-remove-btn"
            :disabled="uploadingAvatar"
            @click="handleRemoveAvatar"
          >
            {{ t('account.removeAvatar') }}
          </button>
        </div>
      </div>
    </div>

    <el-form
      ref="profileFormRef"
      :model="profileForm"
      :rules="profileRules"
      label-position="top"
      hide-required-asterisk
      class="tg-form"
    >
      <div class="tg-card">
        <el-form-item :label="t('account.nickname')" prop="nickname">
          <el-input v-model="profileForm.nickname" maxlength="64" show-word-limit />
        </el-form-item>
        <el-form-item :label="t('account.bio')" prop="bio" :class="{ 'last-item': !showExternalUrlInput }">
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

        <div class="external-url-disclosure">
          <button
            type="button"
            class="disclosure-toggle"
            data-testid="toggle-external-avatar-url"
            @click="showExternalUrlInput = !showExternalUrlInput"
          >
            <span>{{ t('account.externalAvatarToggle') }}</span>
            <ChatIcon :name="showExternalUrlInput ? 'chevron-up' : 'chevron-down'" :size="14" />
          </button>
          <Transition name="fold-panel">
            <el-form-item
              v-if="showExternalUrlInput"
              :label="t('account.avatarUrl')"
              prop="avatar_url"
              class="last-item external-url-item"
            >
              <el-input
                v-model="profileForm.avatar_url"
                maxlength="255"
                placeholder="https://..."
                clearable
              />
            </el-form-item>
          </Transition>
        </div>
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
        <div class="switch-row">
          <div class="switch-meta">
            <span class="switch-title">{{ t('account.allowSearchByUsername') }}</span>
          </div>
          <el-switch
            v-model="profileForm.allow_search_by_username"
            data-testid="allow-search-switch"
          />
        </div>
      </div>

      <div class="tg-card danger-zone-card">
        <div class="danger-zone-row">
          <div class="danger-zone-copy">
            <div class="danger-zone-title">{{ t('account.deleteAccountEntryTitle') }}</div>
            <div class="danger-zone-sub">{{ t('account.deleteAccountEntrySub') }}</div>
          </div>
          <el-button
            type="danger"
            plain
            size="small"
            data-testid="open-delete-account-btn"
            @click="switchToDeleteAccount"
          >
            {{ t('account.deleteAccountBtn') }}
          </el-button>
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
      <el-form
        ref="passwordFormRef"
        :model="passwordForm"
        :rules="passwordRules"
        label-position="top"
        hide-required-asterisk
      >
        <el-form-item :label="t('account.oldPwd')" prop="old_password">
          <el-input v-model="passwordForm.old_password" type="password" show-password />
        </el-form-item>
        <el-form-item :label="t('account.newPwd')" prop="new_password">
          <el-input v-model="passwordForm.new_password" type="password" show-password />
        </el-form-item>
        <el-form-item :label="t('account.confirmNewPwd')" prop="confirm_password" class="last-item">
          <el-input
            v-model="passwordForm.confirm_password"
            type="password"
            show-password
            @keyup.enter="onConfirmPasswordEnter"
          />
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

  <!-- 永久注销并物理销毁账号 -->
  <el-dialog v-model="deleteAccountVisible" :title="t('account.deleteAccountTitle')" width="430px">
    <div class="logout-hero">
      <div class="banner-icon danger">
        <ChatIcon name="trash" :size="20" />
      </div>
      <p class="logout-desc">{{ t('account.deleteAccountDesc') }}</p>
    </div>

    <div class="tg-card">
      <el-form label-position="top" hide-required-asterisk @submit.prevent="handleDeleteAccount">
        <el-form-item :label="t('account.deleteAccountPwdLabel')" class="last-item">
          <el-input
            v-model="deleteAccountPassword"
            type="password"
            show-password
            data-testid="delete-account-password-input"
            :placeholder="t('account.deleteAccountPwdPlaceholder')"
            @keyup.enter="onDeleteAccountEnter"
          />
        </el-form-item>
      </el-form>
    </div>

    <template #footer>
      <el-button :disabled="deletingAccount" @click="deleteAccountVisible = false">
        {{ t('common.cancel') }}
      </el-button>
      <el-button
        type="danger"
        data-testid="confirm-delete-account-btn"
        :loading="deletingAccount"
        :disabled="!deleteAccountPassword.trim()"
        @click="handleDeleteAccount"
      >
        {{ t('account.deleteAccountConfirmBtn') }}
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
import UserAvatar from '@/components/UserAvatar.vue';
import { changePassword } from '@/api/auth';
import { extractApiErrorMessage } from '@/api/http';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import type { UserProfile } from '@/types/auth';
import { cropAndCompressAvatar, resolveAvatarUrl } from '@/utils/avatar';
import { logger } from '@/utils/logger';

const { t } = useI18n();
const store = useStore();
const router = useRouter();
const { resetOnLogout } = usePrivacyGuard(false);

const user = computed(() => store.getters.currentUser as UserProfile | null);

const profileVisible = ref(false);
const passwordVisible = ref(false);
const logoutVisible = ref(false);
const deleteAccountVisible = ref(false);

const savingProfile = ref(false);
const savingPassword = ref(false);
const loggingOut = ref(false);
const deletingAccount = ref(false);
const uploadingAvatar = ref(false);
const showExternalUrlInput = ref(false);
const clearLocalRecords = ref(false);
const deleteAccountPassword = ref('');

const profileFormRef = ref<FormInstance>();
const passwordFormRef = ref<FormInstance>();
const avatarFileInputRef = ref<HTMLInputElement | null>(null);

const profileForm = reactive({
  nickname: '',
  bio: '',
  avatar_url: '',
  hide_online: false,
  hide_read_receipt: false,
  allow_search_by_username: true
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
  bio: [{ max: 120, message: t('account.bioMax'), trigger: 'blur' }],
  avatar_url: [
    {
      validator: (_rule, value: string, callback) => {
        const trimmed = (value ?? '').trim();
        if (!trimmed) {
          callback();
          return;
        }
        if (!resolveAvatarUrl(trimmed)) {
          callback(new Error(t('account.avatarUrlInvalid')));
          return;
        }
        callback();
      },
      trigger: 'blur'
    }
  ]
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
  showExternalUrlInput.value = false;
  profileForm.nickname = user.value?.nickname ?? '';
  profileForm.bio = user.value?.bio ?? '';
  profileForm.avatar_url = user.value?.avatar_url ?? '';
  profileForm.hide_online = user.value?.hide_online ?? false;
  profileForm.hide_read_receipt = user.value?.hide_read_receipt ?? false;
  profileForm.allow_search_by_username = user.value?.allow_search_by_username ?? true;
  profileVisible.value = true;
}

function triggerAvatarPicker(): void {
  if (uploadingAvatar.value) return;
  avatarFileInputRef.value?.click();
}

async function handleAvatarFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (input) {
    input.value = '';
  }
  if (!file) return;

  uploadingAvatar.value = true;
  try {
    const cropped = await cropAndCompressAvatar(file);
    const updated = (await store.dispatch('uploadAvatar', {
      blob: cropped.blob,
      filename: cropped.filename
    })) as UserProfile;
    profileForm.avatar_url = updated.avatar_url ?? '';
    ElMessage.success(t('account.avatarUploaded'));
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : '';
    if (errMsg === 'type') {
      ElMessage.warning(t('account.avatarInvalidType'));
    } else if (errMsg === 'size') {
      ElMessage.warning(t('account.avatarTooLarge'));
    } else {
      ElMessage.error(extractApiErrorMessage(err, t('account.avatarUploadFailed')));
    }
    logger.warn('account', 'upload_avatar', '上传头像失败', undefined, err);
  } finally {
    uploadingAvatar.value = false;
  }
}

async function handleRemoveAvatar(): Promise<void> {
  if (uploadingAvatar.value) return;
  uploadingAvatar.value = true;
  try {
    const updated = (await store.dispatch('updateProfile', {
      avatar_url: ''
    })) as UserProfile;
    profileForm.avatar_url = updated.avatar_url ?? '';
    ElMessage.success(t('account.avatarRemoved'));
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('account.profileUpdateFailed')));
    logger.warn('account', 'remove_avatar', '移除头像失败', undefined, err);
  } finally {
    uploadingAvatar.value = false;
  }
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

function openDeleteAccount(): void {
  deleteAccountPassword.value = '';
  deleteAccountVisible.value = true;
}

function switchToDeleteAccount(): void {
  profileVisible.value = false;
  openDeleteAccount();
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
      hide_read_receipt: profileForm.hide_read_receipt,
      allow_search_by_username: profileForm.allow_search_by_username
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

function onConfirmPasswordEnter(event: Event): void {
  const kb = event as KeyboardEvent;
  if (kb.isComposing || kb.key === 'Process' || kb.keyCode === 229 || savingPassword.value) {
    return;
  }
  void handleChangePassword();
}

async function handleChangePassword(): Promise<void> {
  const ok = await passwordFormRef.value?.validate().catch(() => false);
  if (!ok) return;

  savingPassword.value = true;
  try {
    const res = await changePassword({
      old_password: passwordForm.old_password,
      new_password: passwordForm.new_password
    });
    if (res?.tokens?.access_token) {
      await store.dispatch('rotateSessionTokens', res.tokens);
    }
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

function onDeleteAccountEnter(event: Event): void {
  const kb = event as KeyboardEvent;
  if (kb.isComposing || kb.key === 'Process' || kb.keyCode === 229 || deletingAccount.value) {
    return;
  }
  if (deleteAccountPassword.value.trim()) {
    void handleDeleteAccount();
  }
}

async function handleDeleteAccount(): Promise<void> {
  const pwd = deleteAccountPassword.value;
  if (!pwd.trim()) {
    ElMessage.warning(t('account.deleteAccountPwdRequired'));
    return;
  }
  deletingAccount.value = true;
  try {
    await store.dispatch('deleteAccount', { password: pwd });
    resetOnLogout();
    deleteAccountVisible.value = false;
    deleteAccountPassword.value = '';
    ElMessage.success(t('account.deleteAccountSuccess'));
    await router.push({ name: 'login' });
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('account.deleteAccountFailed')));
    logger.warn('account', 'delete_account', '永久注销账号失败', undefined, err);
  } finally {
    deletingAccount.value = false;
  }
}

defineExpose({
  openProfile,
  openPassword,
  openLogout,
  openDeleteAccount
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
  width: 64px;
  height: 64px;
  flex-shrink: 0;
}

.hero-avatar-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  overflow: hidden;
  transition: transform 0.16s @ease-spring;

  &:hover:not(:disabled) {
    .hero-camera-overlay {
      opacity: 1;
    }
  }

  &:active:not(:disabled) {
    transform: scale(0.96);
  }

  &:disabled {
    cursor: wait;
  }
}

.hero-camera-overlay {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.48);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.18s ease;

  &.is-uploading {
    opacity: 1;
    background: rgba(15, 23, 42, 0.56);
  }
}

.avatar-spinner {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2.5px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  animation: avatar-spin 0.72s linear infinite;
}

@keyframes avatar-spin {
  to {
    transform: rotate(360deg);
  }
}

.sr-only-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.hero-avatar-actions {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.hero-text-action {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.14s ease;

  &.primary {
    color: @accent-color;
  }

  &.danger {
    color: @danger-color;
  }

  &:hover:not(:disabled) {
    opacity: 0.78;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
    border-radius: 6px;
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.external-url-disclosure {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid @border-subtle;
}

.disclosure-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  padding: 2px 0;
  font-size: 12px;
  font-weight: 500;
  color: @text-secondary;
  cursor: pointer;
  transition: color 0.14s ease;

  &:hover {
    color: @text-primary;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
    border-radius: 6px;
  }
}

.external-url-item {
  margin-top: 10px;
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

.danger-zone-card {
  border-color: rgba(220, 38, 38, 0.28);
  background-color: @danger-soft;
}

.danger-zone-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.danger-zone-copy {
  min-width: 0;
  flex: 1;
}

.danger-zone-title {
  font-size: 13px;
  font-weight: 700;
  color: @danger-color;
}

.danger-zone-sub {
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.45;
  color: @text-secondary;
}

@media (max-width: 480px) {
  .profile-hero {
    flex-direction: column;
    text-align: center;
  }

  .hero-meta {
    width: 100%;
  }

  .hero-avatar-actions {
    justify-content: center;
    flex-wrap: wrap;
  }
}
</style>
