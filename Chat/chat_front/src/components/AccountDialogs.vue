<template>
  <!-- 编辑个人资料 -->
  <el-dialog v-model="profileVisible" title="编辑个人资料" width="440px">
    <el-form ref="profileFormRef" :model="profileForm" :rules="profileRules" label-position="top">
      <el-form-item label="昵称" prop="nickname">
        <el-input v-model="profileForm.nickname" maxlength="64" show-word-limit />
      </el-form-item>
      <el-form-item label="个人简介（最多 120 字）" prop="bio">
        <el-input
          v-model="profileForm.bio"
          type="textarea"
          :rows="3"
          maxlength="120"
          show-word-limit
          placeholder="介绍一下自己"
        />
      </el-form-item>
      <el-form-item label="头像 URL（可选）" prop="avatar_url">
        <el-input v-model="profileForm.avatar_url" maxlength="255" placeholder="https://..." />
      </el-form-item>
      <el-form-item label="隐私设置">
        <div class="privacy-switches">
          <el-switch v-model="profileForm.hide_online" active-text="隐藏在线状态与最后上线时间" />
          <el-switch v-model="profileForm.hide_read_receipt" active-text="关闭发送已读回执" />
        </div>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="profileVisible = false">取消</el-button>
      <el-button type="primary" :loading="savingProfile" @click="handleSaveProfile">保存</el-button>
    </template>
  </el-dialog>

  <!-- 修改密码 -->
  <el-dialog v-model="passwordVisible" title="修改密码" width="420px">
    <el-form ref="passwordFormRef" :model="passwordForm" :rules="passwordRules" label-position="top">
      <el-form-item label="原密码" prop="old_password">
        <el-input v-model="passwordForm.old_password" type="password" show-password />
      </el-form-item>
      <el-form-item label="新密码（至少 8 位）" prop="new_password">
        <el-input v-model="passwordForm.new_password" type="password" show-password />
      </el-form-item>
      <el-form-item label="确认新密码" prop="confirm_password">
        <el-input v-model="passwordForm.confirm_password" type="password" show-password />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="passwordVisible = false">取消</el-button>
      <el-button type="primary" :loading="savingPassword" @click="handleChangePassword">确认修改</el-button>
    </template>
  </el-dialog>

  <!-- 安全退出 -->
  <el-dialog v-model="logoutVisible" title="安全退出登录" width="400px">
    <p class="logout-desc">退出后将清除本机登录令牌。请选择是否同时清空本地加密聊天记录：</p>
    <el-checkbox v-model="clearLocalRecords">
      同时清除本地存储的加密聊天记录与会话数据
    </el-checkbox>
    <template #footer>
      <el-button @click="logoutVisible = false">取消</el-button>
      <el-button type="danger" :loading="loggingOut" @click="handleLogout">确认退出</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import type { FormInstance, FormRules } from 'element-plus';
import { ElMessage } from 'element-plus';
import { changePassword } from '@/api/auth';
import { extractApiErrorMessage } from '@/api/http';
import type { UserProfile } from '@/types/auth';
import { logger } from '@/utils/logger';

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

const profileRules: FormRules = {
  nickname: [
    { required: true, message: '昵称不能为空', trigger: 'blur' },
    { min: 1, max: 64, message: '昵称长度需在 1–64 个字符之间', trigger: 'blur' }
  ],
  bio: [{ max: 120, message: '个人简介不能超过 120 个字符', trigger: 'blur' }]
};

const passwordRules: FormRules = {
  old_password: [{ required: true, message: '请输入原密码', trigger: 'blur' }],
  new_password: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    { min: 8, message: '新密码至少 8 位', trigger: 'blur' }
  ],
  confirm_password: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== passwordForm.new_password) {
          callback(new Error('两次输入的新密码不一致'));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ]
};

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
    ElMessage.success('个人资料已更新');
    profileVisible.value = false;
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, '更新个人资料失败'));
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
    ElMessage.success('密码已修改');
    passwordVisible.value = false;
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, '修改密码失败'));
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
    ElMessage.success('已安全退出登录');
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
