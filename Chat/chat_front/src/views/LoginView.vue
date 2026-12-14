<template>
  <div class="auth-page">
    <div class="auth-card">
      <header class="brand-header">
        <div class="brand-logo" aria-hidden="true">E2E</div>
        <div>
          <h1 class="brand-title">CipherChat</h1>
          <p class="brand-subtitle">极简自托管 · 端对端加密聊天</p>
        </div>
      </header>

      <section class="server-box">
        <div class="server-box-header">
          <span class="server-label">Server URL</span>
          <span class="status-pill" :class="`status-${healthState}`">{{ healthLabel }}</span>
        </div>
        <div class="server-input-row">
          <el-input
            v-model="serverUrlInput"
            placeholder="例如 https://chat.example.com 或 http://127.0.0.1:8090"
            size="default"
            @keyup.enter="handleProbeServer"
          />
          <el-button :loading="healthState === 'checking'" @click="handleProbeServer">
            检测连通性
          </el-button>
        </div>
        <p v-if="healthMessage" class="server-hint" :class="{ 'is-error': healthState === 'error' }">
          {{ healthMessage }}
        </p>
      </section>

      <el-tabs v-model="activeTab" class="auth-tabs" stretch>
        <el-tab-pane label="登录" name="login">
          <el-form
            ref="loginFormRef"
            :model="loginForm"
            :rules="loginRules"
            label-position="top"
            @submit.prevent="handleLogin"
          >
            <el-form-item label="用户名" prop="username">
              <el-input
                v-model="loginForm.username"
                placeholder="3–32 位字母、数字或下划线"
                autocomplete="username"
              />
            </el-form-item>
            <el-form-item label="密码" prop="password">
              <el-input
                v-model="loginForm.password"
                type="password"
                show-password
                placeholder="请输入密码"
                autocomplete="current-password"
                @keyup.enter="handleLogin"
              />
            </el-form-item>
            <el-button
              type="primary"
              class="submit-btn"
              :loading="submitting"
              native-type="submit"
            >
              登录
            </el-button>
          </el-form>
        </el-tab-pane>

        <el-tab-pane label="注册" name="register">
          <el-form
            ref="registerFormRef"
            :model="registerForm"
            :rules="registerRules"
            label-position="top"
            @submit.prevent="handleRegister"
          >
            <el-form-item label="用户名" prop="username">
              <el-input
                v-model="registerForm.username"
                placeholder="3–32 位字母、数字或下划线（全局唯一）"
                autocomplete="username"
              />
            </el-form-item>
            <el-form-item label="昵称（可选）" prop="nickname">
              <el-input
                v-model="registerForm.nickname"
                placeholder="默认与用户名一致"
                maxlength="64"
              />
            </el-form-item>
            <el-form-item label="密码" prop="password">
              <el-input
                v-model="registerForm.password"
                type="password"
                show-password
                placeholder="至少 8 位字符"
                autocomplete="new-password"
              />
            </el-form-item>
            <el-form-item label="确认密码" prop="confirmPassword">
              <el-input
                v-model="registerForm.confirmPassword"
                type="password"
                show-password
                placeholder="请再次输入密码"
                autocomplete="new-password"
                @keyup.enter="handleRegister"
              />
            </el-form-item>
            <el-button
              type="primary"
              class="submit-btn"
              :loading="submitting"
              native-type="submit"
            >
              创建账号
            </el-button>
          </el-form>
        </el-tab-pane>
      </el-tabs>

      <el-alert
        v-if="authError"
        :title="authError"
        type="error"
        show-icon
        :closable="false"
        class="auth-error-alert"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import type { FormInstance, FormRules } from 'element-plus';
import { ElMessage } from 'element-plus';
import { probeServerHealth } from '@/api/auth';
import { extractApiErrorMessage } from '@/api/http';
import { logger } from '@/utils/logger';

type HealthState = 'idle' | 'checking' | 'ok' | 'error';

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

const store = useStore();
const router = useRouter();

const activeTab = ref<'login' | 'register'>('login');
const serverUrlInput = ref<string>(store.state.serverUrl as string);
const healthState = ref<HealthState>('idle');
const healthMessage = ref<string>('');
const authError = ref<string>('');
const submitting = ref<boolean>(false);

const loginFormRef = ref<FormInstance>();
const registerFormRef = ref<FormInstance>();

const loginForm = reactive({
  username: '',
  password: ''
});

const registerForm = reactive({
  username: '',
  nickname: '',
  password: '',
  confirmPassword: ''
});

const healthLabel = computed(() => {
  switch (healthState.value) {
    case 'checking':
      return '检测中';
    case 'ok':
      return '已连通';
    case 'error':
      return '不可达';
    default:
      return '未检测';
  }
});

const loginRules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { pattern: USERNAME_PATTERN, message: '用户名需为 3–32 位字母、数字或下划线', trigger: 'blur' }
  ],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }]
};

const registerRules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { pattern: USERNAME_PATTERN, message: '用户名需为 3–32 位字母、数字或下划线', trigger: 'blur' }
  ],
  password: [
    { required: true, message: '请设置密码', trigger: 'blur' },
    { min: 8, message: '密码长度至少为 8 位', trigger: 'blur' }
  ],
  confirmPassword: [
    { required: true, message: '请再次输入密码', trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== registerForm.password) {
          callback(new Error('两次输入的密码不一致'));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ]
};

async function applyServerUrlIfValid(): Promise<boolean> {
  try {
    const normalized = (await store.dispatch('updateServerUrl', serverUrlInput.value)) as string;
    serverUrlInput.value = normalized;
    return true;
  } catch (err) {
    healthState.value = 'error';
    healthMessage.value = extractApiErrorMessage(err, '服务器地址格式无效');
    return false;
  }
}

async function handleProbeServer(): Promise<void> {
  authError.value = '';
  const valid = await applyServerUrlIfValid();
  if (!valid) return;

  healthState.value = 'checking';
  healthMessage.value = '';
  try {
    const info = await probeServerHealth(serverUrlInput.value);
    healthState.value = 'ok';
    healthMessage.value = `服务正常（${info.service} v${info.version}）`;
    logger.info('auth_view', 'probe_health', '服务器连通性探测成功', { server_url: serverUrlInput.value });
  } catch (err) {
    healthState.value = 'error';
    healthMessage.value = extractApiErrorMessage(err, '无法连接到该服务器地址，请检查网络或地址');
    logger.warn('auth_view', 'probe_health', '服务器连通性探测失败', { server_url: serverUrlInput.value }, err);
  }
}

async function handleLogin(): Promise<void> {
  authError.value = '';
  const validUrl = await applyServerUrlIfValid();
  if (!validUrl) return;

  const formOk = await loginFormRef.value?.validate().catch(() => false);
  if (!formOk) return;

  submitting.value = true;
  try {
    await store.dispatch('login', {
      username: loginForm.username.trim(),
      password: loginForm.password
    });
    ElMessage.success('登录成功');
    await router.push({ name: 'home' });
  } catch (err) {
    authError.value = extractApiErrorMessage(err, '登录失败，请检查用户名或密码');
    logger.warn('auth_view', 'login', '用户登录失败', { username: loginForm.username }, err);
  } finally {
    submitting.value = false;
  }
}

async function handleRegister(): Promise<void> {
  authError.value = '';
  const validUrl = await applyServerUrlIfValid();
  if (!validUrl) return;

  const formOk = await registerFormRef.value?.validate().catch(() => false);
  if (!formOk) return;

  submitting.value = true;
  try {
    await store.dispatch('register', {
      username: registerForm.username.trim(),
      nickname: registerForm.nickname.trim() || undefined,
      password: registerForm.password
    });
    ElMessage.success('注册成功');
    await router.push({ name: 'home' });
  } catch (err) {
    authError.value = extractApiErrorMessage(err, '注册失败，请稍后重试');
    logger.warn('auth_view', 'register', '用户注册失败', { username: registerForm.username }, err);
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  void handleProbeServer();
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.auth-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background-color: @bg-page;
}

.auth-card {
  width: 100%;
  max-width: 420px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-md;
  padding: 28px 24px;
}

.brand-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
}

.brand-logo {
  width: 42px;
  height: 42px;
  border-radius: @radius-sm;
  background-color: @accent-color;
  color: #ffffff;
  font-weight: 700;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  letter-spacing: 0.5px;
}

.brand-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  color: @text-primary;
}

.brand-subtitle {
  margin: 2px 0 0;
  font-size: 13px;
  color: @text-secondary;
}

.server-box {
  background-color: @bg-subtle;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  padding: 12px;
  margin-bottom: 18px;
}

.server-box-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.server-label {
  font-size: 12px;
  font-weight: 600;
  color: @text-secondary;
}

.status-pill {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background-color: #e5e7eb;
  color: @text-secondary;

  &.status-ok {
    background-color: #dcfce7;
    color: @success-color;
  }

  &.status-error {
    background-color: #fee2e2;
    color: @danger-color;
  }

  &.status-checking {
    background-color: #dbeafe;
    color: @accent-color;
  }
}

.server-input-row {
  display: flex;
  gap: 8px;
}

.server-hint {
  margin: 8px 0 0;
  font-size: 12px;
  color: @text-secondary;
  word-break: break-all;

  &.is-error {
    color: @danger-color;
  }
}

.auth-tabs {
  margin-top: 4px;
}

.submit-btn {
  width: 100%;
  margin-top: 8px;
}

.auth-error-alert {
  margin-top: 14px;
}
</style>
