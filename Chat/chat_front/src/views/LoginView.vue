<template>
  <div class="auth-page">
    <span class="ambient-orb orb-emerald" aria-hidden="true" />
    <span class="ambient-orb orb-blue" aria-hidden="true" />

    <div class="auth-card" :class="{ 'is-error-shake': errorShaking }">
      <div class="top-utility-bar">
        <button type="button" class="util-btn" @click="toggleLocale">
          {{ currentLocale === 'zh-CN' ? 'EN' : '中文' }}
        </button>
        <button type="button" class="util-btn" @click="cycleTheme">
          {{ themeLabel }}
        </button>
      </div>

      <header class="brand-header">
        <div class="brand-logo" aria-hidden="true">
          <ChatIcon name="shield-e2ee" :size="24" :stroke-width="1.9" />
        </div>
        <div>
          <h1 class="brand-title">{{ t('common.appName') }}</h1>
          <p class="brand-subtitle">{{ t('common.tagline') }}</p>
        </div>
      </header>

      <section
        class="server-box"
        :class="{
          'is-native-setup': showNativeSetupHint,
          'is-expanded': isServerPanelOpen
        }"
      >
        <button
          type="button"
          class="server-box-header"
          data-testid="server-capsule-toggle"
          :aria-expanded="isServerPanelOpen"
          @click="toggleServerPanel"
        >
          <span class="server-summary">
            <span class="server-label">{{ t('auth.serverUrl') }}</span>
            <span class="server-host-chip">{{ compactServerHost }}</span>
          </span>
          <span class="server-header-right">
            <span class="status-pill" :class="`status-${healthState}`">
              <span class="status-dot" aria-hidden="true" />
              <span>{{ healthLabel }}</span>
            </span>
            <ChatIcon
              name="chevron-down"
              :size="14"
              class="server-chevron"
              :class="{ open: isServerPanelOpen }"
            />
          </span>
        </button>

        <Transition name="fold-panel">
          <div v-if="isServerPanelOpen" class="server-fold-body">
            <Transition name="hint-fade">
              <div v-if="showNativeSetupHint" class="native-setup-banner">
                <strong>{{ t('native.serverSetupTitle') }}</strong>
                <p>{{ t('native.serverSetupHint') }}</p>
              </div>
            </Transition>
            <div class="server-input-row">
              <el-input
                v-model="serverUrlInput"
                :placeholder="t('auth.serverUrlPlaceholder')"
                size="default"
                @keyup.enter="handleProbeServer"
              />
              <el-button :loading="healthState === 'checking'" @click="handleProbeServer">
                {{ t('auth.probeBtn') }}
              </el-button>
            </div>
            <Transition name="hint-fade">
              <p
                v-if="showInsecureHttpHint"
                class="server-security-hint"
                data-testid="insecure-http-hint"
              >
                {{ t('native.insecureHttpWarning') }}
              </p>
            </Transition>
            <p v-if="healthMessage" class="server-hint" :class="{ 'is-error': healthState === 'error' }">
              {{ healthMessage }}
            </p>
          </div>
        </Transition>
      </section>

      <el-tabs v-model="activeTab" class="auth-tabs" stretch>
        <el-tab-pane :label="t('auth.loginTab')" name="login">
          <el-form
            ref="loginFormRef"
            :model="loginForm"
            :rules="loginRules"
            label-position="top"
            hide-required-asterisk
            @submit.prevent="handleLogin"
          >
            <el-form-item :label="t('auth.username')" prop="username">
              <el-input
                v-model="loginForm.username"
                :placeholder="t('auth.usernamePlaceholder')"
                autocomplete="username"
              />
            </el-form-item>
            <el-form-item :label="t('auth.password')" prop="password">
              <el-input
                v-model="loginForm.password"
                type="password"
                show-password
                :placeholder="t('auth.passwordPlaceholder')"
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
              {{ t('auth.loginBtn') }}
            </el-button>
          </el-form>
        </el-tab-pane>

        <el-tab-pane :label="t('auth.registerTab')" name="register">
          <el-form
            ref="registerFormRef"
            :model="registerForm"
            :rules="registerRules"
            label-position="top"
            hide-required-asterisk
            @submit.prevent="handleRegister"
          >
            <el-form-item :label="t('auth.username')" prop="username">
              <el-input
                v-model="registerForm.username"
                :placeholder="t('auth.usernameRegisterPlaceholder')"
                autocomplete="username"
              />
            </el-form-item>
            <el-form-item :label="t('auth.nicknameOptional')" prop="nickname">
              <el-input
                v-model="registerForm.nickname"
                :placeholder="t('auth.nicknamePlaceholder')"
                maxlength="64"
              />
            </el-form-item>
            <el-form-item :label="t('auth.password')" prop="password">
              <el-input
                v-model="registerForm.password"
                type="password"
                show-password
                :placeholder="t('auth.passwordRegisterPlaceholder')"
                autocomplete="new-password"
              />
            </el-form-item>
            <el-form-item :label="t('auth.confirmPassword')" prop="confirmPassword">
              <el-input
                v-model="registerForm.confirmPassword"
                type="password"
                show-password
                :placeholder="t('auth.confirmPasswordPlaceholder')"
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
              {{ t('auth.registerBtn') }}
            </el-button>
          </el-form>
        </el-tab-pane>
      </el-tabs>

      <Transition name="hint-fade">
        <el-alert
          v-if="authError"
          :title="authError"
          type="error"
          show-icon
          :closable="false"
          class="auth-error-alert"
        />
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import type { FormInstance, FormRules } from 'element-plus';
import { ElMessage } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { probeServerHealth } from '@/api/auth';
import { extractApiErrorMessage } from '@/api/http';
import { setAppLocale, type AppLocale } from '@/i18n/index';
import { useTheme, type ThemeMode } from '@/composables/useTheme';
import { isInsecureHttpServerUrl, needsNativeServerSetup } from '@/config';
import { logger } from '@/utils/logger';

type HealthState = 'idle' | 'checking' | 'ok' | 'error';

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

const { t, locale } = useI18n();
const { themeMode, setThemeMode } = useTheme();
const store = useStore();
const router = useRouter();

const currentLocale = computed(() => locale.value as AppLocale);
const activeTab = ref<'login' | 'register'>('login');
const serverUrlInput = ref<string>(store.state.serverUrl as string);
const showNativeSetupHint = ref<boolean>(needsNativeServerSetup());
const showInsecureHttpHint = computed(() => isInsecureHttpServerUrl(serverUrlInput.value));
const healthState = ref<HealthState>('idle');
const healthMessage = ref<string>('');
const authError = ref<string>('');
const submitting = ref<boolean>(false);
const errorShaking = ref<boolean>(false);
let errorShakeTimer: ReturnType<typeof setTimeout> | null = null;

function triggerAuthErrorShake(): void {
  if (errorShakeTimer) clearTimeout(errorShakeTimer);
  errorShaking.value = false;
  requestAnimationFrame(() => {
    errorShaking.value = true;
    errorShakeTimer = setTimeout(() => {
      errorShakeTimer = null;
      errorShaking.value = false;
    }, 340);
  });
}
const serverExpanded = ref<boolean>(showNativeSetupHint.value);

const isServerPanelOpen = computed(() => serverExpanded.value);

watch([showNativeSetupHint, healthState], ([nativeHint, state], [prevHint, prevState]) => {
  if ((nativeHint && !prevHint) || (state === 'error' && prevState !== 'error')) {
    serverExpanded.value = true;
  }
});

const compactServerHost = computed(() => {
  const raw = (serverUrlInput.value || '').trim();
  if (!raw) return '—';
  return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
});

function toggleServerPanel(): void {
  serverExpanded.value = !serverExpanded.value;
}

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

const themeLabel = computed(() => {
  if (themeMode.value === 'dark') return t('settings.themeDark');
  if (themeMode.value === 'light') return t('settings.themeLight');
  return t('settings.themeSystem');
});

const healthLabel = computed(() => {
  switch (healthState.value) {
    case 'checking':
      return t('auth.statusChecking');
    case 'ok':
      return t('auth.statusOk');
    case 'error':
      return t('auth.statusError');
    default:
      return t('auth.statusIdle');
  }
});

const loginRules = computed<FormRules>(() => ({
  username: [
    { required: true, message: t('auth.ruleUsernameRequired'), trigger: 'blur' },
    { pattern: USERNAME_PATTERN, message: t('auth.ruleUsernamePattern'), trigger: 'blur' }
  ],
  password: [{ required: true, message: t('auth.rulePasswordRequired'), trigger: 'blur' }]
}));

const registerRules = computed<FormRules>(() => ({
  username: [
    { required: true, message: t('auth.ruleUsernameRequired'), trigger: 'blur' },
    { pattern: USERNAME_PATTERN, message: t('auth.ruleUsernamePattern'), trigger: 'blur' }
  ],
  password: [
    { required: true, message: t('auth.rulePasswordRequired'), trigger: 'blur' },
    { min: 8, message: t('auth.rulePasswordMin'), trigger: 'blur' }
  ],
  confirmPassword: [
    { required: true, message: t('auth.ruleConfirmRequired'), trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== registerForm.password) {
          callback(new Error(t('auth.rulePasswordMismatch')));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ]
}));

function toggleLocale(): void {
  setAppLocale(currentLocale.value === 'zh-CN' ? 'en-US' : 'zh-CN');
}

function cycleTheme(): void {
  const order: ThemeMode[] = ['light', 'dark', 'system'];
  const next = order[(order.indexOf(themeMode.value) + 1) % order.length];
  setThemeMode(next);
}

async function applyServerUrlIfValid(): Promise<boolean> {
  try {
    const normalized = (await store.dispatch('updateServerUrl', serverUrlInput.value)) as string;
    serverUrlInput.value = normalized;
    showNativeSetupHint.value = false;
    return true;
  } catch (err) {
    healthState.value = 'error';
    healthMessage.value = extractApiErrorMessage(err, t('auth.probeFailed'));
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
    healthMessage.value = t('auth.probeOk', {
      service: info.service || 'cipherchat',
      version: info.version || '1.0'
    });
    logger.info('auth_view', 'probe_health', '服务器连通性探测成功', { server_url: serverUrlInput.value });
  } catch (err) {
    healthState.value = 'error';
    healthMessage.value = extractApiErrorMessage(err, t('auth.probeFailed'));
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
    ElMessage.success(t('auth.loginSuccess'));
    await router.push({ name: 'home' });
  } catch (err) {
    authError.value = extractApiErrorMessage(err, t('auth.loginFailed'));
    triggerAuthErrorShake();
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
    ElMessage.success(t('auth.registerSuccess'));
    await router.push({ name: 'home' });
  } catch (err) {
    authError.value = extractApiErrorMessage(err, t('auth.registerFailed'));
    triggerAuthErrorShake();
    logger.warn('auth_view', 'register', '用户注册失败', { username: registerForm.username }, err);
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  if (!showNativeSetupHint.value) {
    void handleProbeServer();
  }
});

onBeforeUnmount(() => {
  if (errorShakeTimer) clearTimeout(errorShakeTimer);
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.auth-page {
  position: relative;
  overflow: hidden;
  min-height: var(--app-dvh, 100dvh);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
    max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  background:
    radial-gradient(circle at 18% 16%, rgba(16, 185, 129, 0.1), transparent 45%),
    radial-gradient(circle at 82% 84%, rgba(37, 99, 235, 0.11), transparent 48%),
    @bg-page;
}

.ambient-orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(68px);
  pointer-events: none;
  opacity: 0.55;
  animation: ambient-drift 14s ease-in-out infinite alternate;

  &.orb-emerald {
    width: 320px;
    height: 320px;
    top: -70px;
    left: -60px;
    background: rgba(16, 185, 129, 0.18);
  }

  &.orb-blue {
    width: 360px;
    height: 360px;
    right: -80px;
    bottom: -90px;
    background: rgba(59, 130, 246, 0.18);
    animation-delay: -6s;
  }
}

@keyframes ambient-drift {
  0% {
    transform: translate3d(0, 0, 0) scale(1);
  }
  100% {
    transform: translate3d(26px, 18px, 0) scale(1.08);
  }
}

.auth-card {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 420px;
  background: @bg-elevated;
  backdrop-filter: blur(26px) saturate(165%);
  -webkit-backdrop-filter: blur(26px) saturate(165%);
  border: 1px solid @glass-border;
  border-radius: 24px;
  box-shadow: @elevated-shadow, @top-highlight;
  padding: 20px 24px 26px;
  animation: auth-card-enter 260ms @ease-out-expo both;

  &.is-error-shake {
    animation: auth-error-shake 340ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
  }
}

@keyframes auth-error-shake {
  0%,
  100% {
    transform: translateX(0);
  }
  20% {
    transform: translateX(-6px);
  }
  42% {
    transform: translateX(5px);
  }
  64% {
    transform: translateX(-4px);
  }
  84% {
    transform: translateX(2px);
  }
}

@keyframes auth-card-enter {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.988);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.top-utility-bar {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-bottom: 14px;
}

.util-btn {
  position: relative;
  border: 1px solid @border-color;
  background-color: @bg-subtle;
  color: @text-secondary;
  font-size: 12px;
  font-weight: 600;
  min-height: 28px;
  padding: 4px 11px;
  border-radius: 999px;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    color: @text-primary;
    background-color: @bg-hover;
  }

  &:active {
    transform: scale(0.95);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.brand-header {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 20px;
}

.brand-logo {
  width: 48px;
  height: 48px;
  border-radius: 16px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow:
    0 8px 20px @verified-glow,
    inset 0 1px 0 rgba(255, 255, 255, 0.34);
  flex-shrink: 0;
}

.brand-title {
  margin: 0;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: @text-primary;
}

.brand-subtitle {
  margin: 3px 0 0;
  font-size: 13px;
  color: @text-secondary;
}

.server-box {
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: 14px;
  padding: 8px 12px;
  margin-bottom: 16px;
  transition:
    border-color @dur-fast ease,
    box-shadow @dur-fast ease;

  &:hover {
    border-color: @glass-border;
  }

  &.is-native-setup {
    border-color: @accent-color;
    box-shadow: 0 0 0 3px @accent-soft;
  }
}

.server-box-header {
  width: 100%;
  min-height: 30px;
  border: none;
  border-radius: 10px;
  background: transparent;
  padding: 3px 2px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  color: inherit;
  text-align: left;

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 3px;
  }
}

.server-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.server-host-chip {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  color: @text-muted;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 165px;
}

.server-header-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.server-chevron {
  color: @text-muted;
  transition: transform @dur-base @ease-out-expo;

  &.open {
    transform: rotate(180deg);
  }
}

.server-fold-body {
  padding-top: 10px;
  margin-top: 8px;
  border-top: 1px solid @border-subtle;
}

.native-setup-banner {
  margin-bottom: 10px;
  padding: 9px 11px;
  border-radius: @radius-md;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  border-left: 2.5px solid @accent-color;
  color: @text-primary;
  font-size: 12px;
  line-height: 1.5;

  strong {
    display: block;
    margin-bottom: 2px;
    font-weight: 600;
    color: @text-primary;
  }

  p {
    margin: 0;
    color: @text-secondary;
  }
}

.server-label {
  font-size: 12px;
  font-weight: 600;
  color: @text-secondary;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
  background-color: @bg-hover;
  color: @text-secondary;
  transition:
    background-color @dur-base ease,
    color @dur-base ease;

  .status-dot {
    width: 6.5px;
    height: 6.5px;
    border-radius: 50%;
    background-color: currentColor;
    opacity: 0.75;
  }

  &.status-ok {
    background-color: rgba(22, 163, 74, 0.16);
    color: @success-color;

    .status-dot {
      opacity: 1;
      box-shadow: 0 0 6px rgba(16, 185, 129, 0.55);
    }
  }

  &.status-error {
    background-color: rgba(220, 38, 38, 0.16);
    color: @danger-color;

    .status-dot {
      opacity: 1;
    }
  }

  &.status-checking {
    background-color: rgba(37, 99, 235, 0.16);
    color: @accent-color;

    .status-dot {
      opacity: 1;
      animation: status-checking-pulse 1s ease-in-out infinite;
    }
  }
}

@keyframes status-checking-pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(0.72);
    opacity: 0.4;
  }
}

.server-input-row {
  display: flex;
  gap: 8px;
}

.server-security-hint {
  margin: 8px 0 0;
  padding: 7px 10px;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  border-left: 2.5px solid @burn-color;
  font-size: 12px;
  line-height: 1.45;
  color: @text-secondary;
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

  :deep(.el-tab-pane) {
    animation: auth-pane-enter 180ms @ease-out-expo both;
  }
}

@keyframes auth-pane-enter {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.submit-btn {
  width: 100%;
  margin-top: 8px;
}

.auth-error-alert {
  margin-top: 14px;
}

.hint-fade-enter-active {
  transition:
    opacity @dur-base @ease-out-expo,
    transform @dur-base @ease-out-expo;
}

.hint-fade-leave-active {
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.hint-fade-enter-from,
.hint-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (max-width: 480px) {
  .auth-card {
    padding: 18px 18px 22px;
    border-radius: 22px;
  }

  .server-host-chip {
    max-width: 132px;
  }
}

@media (pointer: coarse) {
  .util-btn::after {
    content: '';
    position: absolute;
    inset: -8px -4px;
  }

  .server-box-header {
    min-height: 38px;
  }
}
</style>
