import { reactive } from 'vue';
import type { MessageCryptoProof } from '@/types/message';

export const CRYPTO_MOTION_STORAGE_KEY = 'cipherchat_crypto_motion_v1';

export type MessageMotionKind = 'encrypt-out' | 'decrypt-in';

/**
 * Ephemeral in-memory visual motion registries (never persisted to IndexedDB).
 * Ensures animations trigger strictly once on live send/receive/burn events.
 */
export const animatingMessages = reactive(new Map<string, MessageMotionKind>());
export const shimmerMediaIds = reactive(new Set<string>());
export const burningOutIds = reactive(new Set<string>());

const CIPHER_PREVIEW_MAX = 184;
const CIPHER_PREVIEW_HEAD = 160;
const CIPHER_PREVIEW_TAIL = 24;

export function buildCryptoProof(
  envelopeType: number,
  ciphertext: string,
  mediaSha256?: string
): MessageCryptoProof {
  const normalizedType: 1 | 2 = envelopeType === 1 ? 1 : 2;
  const ciphertextPreview =
    ciphertext.length > CIPHER_PREVIEW_MAX
      ? `${ciphertext.slice(0, CIPHER_PREVIEW_HEAD)}…${ciphertext.slice(-CIPHER_PREVIEW_TAIL)}`
      : ciphertext;
  const ciphertextBytes = new TextEncoder().encode(ciphertext).byteLength;

  const proof: MessageCryptoProof = {
    envelopeType: normalizedType,
    ciphertextPreview,
    ciphertextBytes
  };
  if (mediaSha256 && mediaSha256.trim().length > 0) {
    proof.mediaCipher = 'AES-256-GCM';
    proof.mediaSha256 = mediaSha256.trim();
  }
  return proof;
}

export function loadCryptoMotionEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  const raw = localStorage.getItem(CRYPTO_MOTION_STORAGE_KEY);
  if (raw === null) return true;
  return raw !== '0' && raw !== 'false';
}

export function saveCryptoMotionEnabled(enabled: boolean): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(CRYPTO_MOTION_STORAGE_KEY, enabled ? '1' : '0');
}

export function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function shouldPlayCryptoMotion(overrideReducedMotion?: boolean): boolean {
  if (!loadCryptoMotionEnabled()) return false;
  if (overrideReducedMotion !== undefined) {
    return !overrideReducedMotion;
  }
  return !isReducedMotionPreferred();
}

export function markMessageAnimating(msgId: string, kind: MessageMotionKind): void {
  if (!shouldPlayCryptoMotion()) return;
  animatingMessages.set(msgId, kind);
}

export function clearMessageAnimating(msgId: string): void {
  animatingMessages.delete(msgId);
}

export function triggerMediaShimmer(msgId: string): void {
  if (!shouldPlayCryptoMotion()) return;
  shimmerMediaIds.add(msgId);
  setTimeout(() => {
    shimmerMediaIds.delete(msgId);
  }, 360);
}

export function markBurningOut(ids: string[]): void {
  for (const id of ids) {
    burningOutIds.add(id);
  }
}

export function clearBurningOut(ids: string[]): void {
  for (const id of ids) {
    burningOutIds.delete(id);
  }
}

export function keyBackupTimestampKey(userId: number): string {
  return `cipherchat_last_key_backup_at_u${userId}`;
}

export function recordLastKeyBackupAt(userId: number, timestampMs = Date.now()): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(keyBackupTimestampKey(userId), String(timestampMs));
}

export function getLastKeyBackupAt(userId: number): number | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(keyBackupTimestampKey(userId));
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
