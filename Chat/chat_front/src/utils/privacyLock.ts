import {
  arrayBufferToBase64,
  arrayBuffersEqual,
  base64ToArrayBuffer,
  utf8ToArrayBuffer
} from '@/crypto/encoding';

const PRIVACY_STORAGE_KEY = 'chat_privacy_guard_v1';
const LOCK_PBKDF2_ITERATIONS = 100000;
export const MAX_LOCK_FAILED_ATTEMPTS = 5;
export const LOCK_COOLDOWN_MS = 30_000;

export type AutoLockTimeoutSeconds = 0 | 60 | 300 | 900;

export const AUTO_LOCK_OPTIONS: { seconds: AutoLockTimeoutSeconds; label: string }[] = [
  { seconds: 60, label: '1 分钟无操作自动锁定' },
  { seconds: 300, label: '5 分钟无操作自动锁定' },
  { seconds: 900, label: '15 分钟无操作自动锁定' },
  { seconds: 0, label: '仅手动锁屏（不自动锁定）' }
];

export interface PrivacyGuardSettings {
  lockEnabled: boolean;
  saltB64: string;
  hashB64: string;
  autoLockSeconds: AutoLockTimeoutSeconds;
  blurOnBackground: boolean;
  failedAttempts: number;
  lockoutUntilMs: number;
}

export function getDefaultPrivacySettings(): PrivacyGuardSettings {
  return {
    lockEnabled: false,
    saltB64: '',
    hashB64: '',
    autoLockSeconds: 300,
    blurOnBackground: false,
    failedAttempts: 0,
    lockoutUntilMs: 0
  };
}

export function loadPrivacySettings(): PrivacyGuardSettings {
  if (typeof localStorage === 'undefined') {
    return getDefaultPrivacySettings();
  }
  const raw = localStorage.getItem(PRIVACY_STORAGE_KEY);
  if (!raw) {
    return getDefaultPrivacySettings();
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PrivacyGuardSettings>;
    const timeout = parsed.autoLockSeconds;
    const validTimeout: AutoLockTimeoutSeconds =
      timeout === 0 || timeout === 60 || timeout === 300 || timeout === 900 ? timeout : 300;
    return {
      lockEnabled: Boolean(parsed.lockEnabled && parsed.saltB64 && parsed.hashB64),
      saltB64: typeof parsed.saltB64 === 'string' ? parsed.saltB64 : '',
      hashB64: typeof parsed.hashB64 === 'string' ? parsed.hashB64 : '',
      autoLockSeconds: validTimeout,
      blurOnBackground: Boolean(parsed.blurOnBackground),
      failedAttempts:
        typeof parsed.failedAttempts === 'number' && parsed.failedAttempts >= 0
          ? Math.floor(parsed.failedAttempts)
          : 0,
      lockoutUntilMs:
        typeof parsed.lockoutUntilMs === 'number' && parsed.lockoutUntilMs > 0
          ? Math.floor(parsed.lockoutUntilMs)
          : 0
    };
  } catch {
    return getDefaultPrivacySettings();
  }
}

export function getRemainingCooldownSeconds(lockoutUntilMs: number, nowMs = Date.now()): number {
  if (!lockoutUntilMs || lockoutUntilMs <= nowMs) return 0;
  return Math.ceil((lockoutUntilMs - nowMs) / 1000);
}

/**
 * Evaluates consecutive failed unlock attempts:
 * triggers a 30-second cooldown when failedAttempts reaches 5 (MAX_LOCK_FAILED_ATTEMPTS).
 */
export function evaluateLockFailure(
  currentFailedAttempts: number,
  nowMs = Date.now()
): { failedAttempts: number; lockoutUntilMs: number; triggeredCooldown: boolean } {
  const nextFailed = Math.max(0, currentFailedAttempts) + 1;
  if (nextFailed >= MAX_LOCK_FAILED_ATTEMPTS) {
    return {
      failedAttempts: 0,
      lockoutUntilMs: nowMs + LOCK_COOLDOWN_MS,
      triggeredCooldown: true
    };
  }
  return {
    failedAttempts: nextFailed,
    lockoutUntilMs: 0,
    triggeredCooldown: false
  };
}

export function savePrivacySettings(
  settings: Omit<PrivacyGuardSettings, 'failedAttempts' | 'lockoutUntilMs'> &
    Partial<Pick<PrivacyGuardSettings, 'failedAttempts' | 'lockoutUntilMs'>>
): void {
  if (typeof localStorage !== 'undefined') {
    const normalized: PrivacyGuardSettings = {
      ...settings,
      failedAttempts: settings.failedAttempts ?? 0,
      lockoutUntilMs: settings.lockoutUntilMs ?? 0
    };
    localStorage.setItem(PRIVACY_STORAGE_KEY, JSON.stringify(normalized));
  }
}

export function validatePasscodeFormat(passcode: string): boolean {
  return passcode.length >= 4 && passcode.length <= 8;
}

async function derivePasscodeHash(passcode: string, saltBytes: Uint8Array): Promise<ArrayBuffer> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前环境不支持 WebCrypto API');
  }
  const keyMaterial = await subtle.importKey(
    'raw',
    utf8ToArrayBuffer(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBuf = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength
  ) as ArrayBuffer;
  return subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuf,
      iterations: LOCK_PBKDF2_ITERATIONS,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
}

/**
 * Generates a random 16-byte salt and computes salted PBKDF2-SHA256 hash of a 4-8 char passcode.
 */
export async function hashAppPasscode(passcode: string): Promise<{ saltB64: string; hashB64: string }> {
  if (!validatePasscodeFormat(passcode)) {
    throw new Error('应用解锁密码长度需为 4–8 位');
  }
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const hashBuf = await derivePasscodeHash(passcode, salt);
  return {
    saltB64: arrayBufferToBase64(salt.buffer),
    hashB64: arrayBufferToBase64(hashBuf)
  };
}

export async function verifyAppPasscode(
  passcode: string,
  saltB64: string,
  expectedHashB64: string
): Promise<boolean> {
  if (!passcode || !saltB64 || !expectedHashB64) {
    return false;
  }
  try {
    const salt = new Uint8Array(base64ToArrayBuffer(saltB64));
    const candidateBuf = await derivePasscodeHash(passcode, salt);
    const expectedBuf = base64ToArrayBuffer(expectedHashB64);
    return arrayBuffersEqual(candidateBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function shouldTriggerAutoLock(params: {
  lockEnabled: boolean;
  isLocked: boolean;
  autoLockSeconds: AutoLockTimeoutSeconds;
  lastActivityAt: number;
  nowMs: number;
}): boolean {
  if (!params.lockEnabled || params.isLocked || params.autoLockSeconds <= 0) {
    return false;
  }
  return params.nowMs - params.lastActivityAt >= params.autoLockSeconds * 1000;
}
