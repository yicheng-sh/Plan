import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  evaluateLockFailure,
  getRemainingCooldownSeconds,
  hashAppPasscode,
  loadPrivacySettings,
  savePrivacySettings,
  shouldTriggerAutoLock,
  verifyAppPasscode,
  type AutoLockTimeoutSeconds,
  type PrivacyGuardSettings
} from '@/utils/privacyLock';
import { logger } from '@/utils/logger';

const settingsState = reactive<PrivacyGuardSettings>(loadPrivacySettings());
const isLocked = ref<boolean>(false);
const isBackgroundBlurred = ref<boolean>(false);
const cooldownRemainingSec = ref<number>(getRemainingCooldownSeconds(settingsState.lockoutUntilMs));
let lastActivityAt = Date.now();
let listenersAttached = false;
let idleCheckTimer: ReturnType<typeof setInterval> | null = null;
let cooldownTickTimer: ReturnType<typeof setInterval> | null = null;
let lastTouchThrottle = 0;

function syncCooldownTicker(): void {
  const remaining = getRemainingCooldownSeconds(settingsState.lockoutUntilMs);
  cooldownRemainingSec.value = remaining;
  if (remaining > 0 && !cooldownTickTimer) {
    cooldownTickTimer = setInterval(() => {
      const next = getRemainingCooldownSeconds(settingsState.lockoutUntilMs);
      cooldownRemainingSec.value = next;
      if (next <= 0 && cooldownTickTimer) {
        clearInterval(cooldownTickTimer);
        cooldownTickTimer = null;
        settingsState.lockoutUntilMs = 0;
        savePrivacySettings({ ...settingsState });
      }
    }, 1000);
  } else if (remaining <= 0 && cooldownTickTimer) {
    clearInterval(cooldownTickTimer);
    cooldownTickTimer = null;
  }
}

function markActivity(): void {
  const now = Date.now();
  if (now - lastTouchThrottle < 1000) return;
  lastTouchThrottle = now;
  lastActivityAt = now;
}

function handleVisibilityChange(): void {
  if (!settingsState.blurOnBackground) {
    isBackgroundBlurred.value = false;
    return;
  }
  isBackgroundBlurred.value = document.visibilityState === 'hidden';
}

function handleWindowBlur(): void {
  if (settingsState.blurOnBackground) {
    isBackgroundBlurred.value = true;
  }
}

function handleWindowFocus(): void {
  isBackgroundBlurred.value = false;
  markActivity();
}

function attachGlobalListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  lastActivityAt = Date.now();

  window.addEventListener('mousemove', markActivity, { passive: true });
  window.addEventListener('keydown', markActivity, { passive: true });
  window.addEventListener('mousedown', markActivity, { passive: true });
  window.addEventListener('touchstart', markActivity, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('blur', handleWindowBlur);
  window.addEventListener('focus', handleWindowFocus);

  idleCheckTimer = setInterval(() => {
    if (
      shouldTriggerAutoLock({
        lockEnabled: settingsState.lockEnabled,
        isLocked: isLocked.value,
        autoLockSeconds: settingsState.autoLockSeconds,
        lastActivityAt,
        nowMs: Date.now()
      })
    ) {
      isLocked.value = true;
      logger.info('privacy', 'auto_lock', '达到无操作超时阈值，已自动锁定应用', {
        timeout_sec: settingsState.autoLockSeconds
      });
    }
  }, 5000);
}

function detachGlobalListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') return;
  listenersAttached = false;

  window.removeEventListener('mousemove', markActivity);
  window.removeEventListener('keydown', markActivity);
  window.removeEventListener('mousedown', markActivity);
  window.removeEventListener('touchstart', markActivity);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('blur', handleWindowBlur);
  window.removeEventListener('focus', handleWindowFocus);

  if (idleCheckTimer) {
    clearInterval(idleCheckTimer);
    idleCheckTimer = null;
  }
  if (cooldownTickTimer) {
    clearInterval(cooldownTickTimer);
    cooldownTickTimer = null;
  }
}

export function usePrivacyGuard(manageLifecycle = false) {
  if (manageLifecycle) {
    onMounted(() => {
      Object.assign(settingsState, loadPrivacySettings());
      syncCooldownTicker();
      attachGlobalListeners();
    });
    onBeforeUnmount(() => {
      detachGlobalListeners();
      isBackgroundBlurred.value = false;
    });
  }

  async function enableAppLock(passcode: string, autoLockSeconds: AutoLockTimeoutSeconds): Promise<void> {
    const { saltB64, hashB64 } = await hashAppPasscode(passcode);
    settingsState.lockEnabled = true;
    settingsState.saltB64 = saltB64;
    settingsState.hashB64 = hashB64;
    settingsState.autoLockSeconds = autoLockSeconds;
    settingsState.failedAttempts = 0;
    settingsState.lockoutUntilMs = 0;
    syncCooldownTicker();
    savePrivacySettings({ ...settingsState });
    lastActivityAt = Date.now();
    logger.info('privacy', 'enable_lock', '已启用本地应用密码锁', {
      auto_lock_sec: autoLockSeconds
    });
  }

  function disableAppLock(): void {
    settingsState.lockEnabled = false;
    settingsState.saltB64 = '';
    settingsState.hashB64 = '';
    settingsState.failedAttempts = 0;
    settingsState.lockoutUntilMs = 0;
    syncCooldownTicker();
    isLocked.value = false;
    savePrivacySettings({ ...settingsState });
    logger.info('privacy', 'disable_lock', '已关闭本地应用密码锁');
  }

  function updateAutoLockSeconds(seconds: AutoLockTimeoutSeconds): void {
    settingsState.autoLockSeconds = seconds;
    savePrivacySettings({ ...settingsState });
    lastActivityAt = Date.now();
  }

  function setBlurOnBackground(enabled: boolean): void {
    settingsState.blurOnBackground = enabled;
    if (!enabled) {
      isBackgroundBlurred.value = false;
    }
    savePrivacySettings({ ...settingsState });
    logger.info('privacy', 'toggle_blur', '已更新切出窗口自动模糊设置', { enabled });
  }

  function lockNow(): boolean {
    if (!settingsState.lockEnabled) return false;
    isLocked.value = true;
    syncCooldownTicker();
    logger.info('privacy', 'manual_lock', '用户手动触发一键锁屏');
    return true;
  }

  async function unlockWithPasscode(passcode: string): Promise<boolean> {
    const remaining = getRemainingCooldownSeconds(settingsState.lockoutUntilMs);
    if (remaining > 0) {
      cooldownRemainingSec.value = remaining;
      syncCooldownTicker();
      return false;
    }

    const ok = await verifyAppPasscode(passcode, settingsState.saltB64, settingsState.hashB64);
    if (ok) {
      isLocked.value = false;
      settingsState.failedAttempts = 0;
      settingsState.lockoutUntilMs = 0;
      syncCooldownTicker();
      savePrivacySettings({ ...settingsState });
      lastActivityAt = Date.now();
      logger.info('privacy', 'unlock', '应用密码锁已解锁');
    } else {
      const outcome = evaluateLockFailure(settingsState.failedAttempts);
      settingsState.failedAttempts = outcome.failedAttempts;
      settingsState.lockoutUntilMs = outcome.lockoutUntilMs;
      savePrivacySettings({ ...settingsState });
      syncCooldownTicker();
      logger.warn('privacy', 'unlock', '应用密码锁解锁失败：口令不匹配', {
        failed_attempts: outcome.failedAttempts,
        triggered_cooldown: outcome.triggeredCooldown
      });
    }
    return ok;
  }

  function setBackgroundBlurActive(active: boolean): void {
    if (!active) {
      isBackgroundBlurred.value = false;
      markActivity();
      return;
    }
    if (settingsState.blurOnBackground) {
      isBackgroundBlurred.value = true;
    }
  }

  function evaluateIdleLockNow(): boolean {
    if (
      shouldTriggerAutoLock({
        lockEnabled: settingsState.lockEnabled,
        isLocked: isLocked.value,
        autoLockSeconds: settingsState.autoLockSeconds,
        lastActivityAt,
        nowMs: Date.now()
      })
    ) {
      isLocked.value = true;
      logger.info('privacy', 'auto_lock', '切回前台检测到无操作超时，已自动锁定应用', {
        timeout_sec: settingsState.autoLockSeconds
      });
      return true;
    }
    return false;
  }

  function resetOnLogout(): void {
    isLocked.value = false;
    isBackgroundBlurred.value = false;
  }

  return {
    settings: settingsState,
    isLocked,
    isBackgroundBlurred,
    cooldownRemainingSec,
    enableAppLock,
    disableAppLock,
    updateAutoLockSeconds,
    setBlurOnBackground,
    setBackgroundBlurActive,
    evaluateIdleLockNow,
    lockNow,
    unlockWithPasscode,
    resetOnLogout
  };
}
