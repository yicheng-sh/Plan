import { getServerUrl } from '@/config';

/**
 * Six restrained Morandi / jewel-tone gradients for deterministic avatar fallbacks.
 */
export const AVATAR_GRADIENT_PALETTE = [
  'linear-gradient(145deg, #3b82f6 0%, #4f46e5 100%)', // Sapphire Indigo
  'linear-gradient(145deg, #0d9488 0%, #059669 100%)', // Deep Emerald Teal
  'linear-gradient(145deg, #6366f1 0%, #7c3aed 100%)', // Muted Amethyst
  'linear-gradient(145deg, #0284c7 0%, #2563eb 100%)', // Ocean Cerulean
  'linear-gradient(145deg, #d97706 0%, #c2410c 100%)', // Warm Amber Terracotta
  'linear-gradient(145deg, #db2777 0%, #9333ea 100%)'  // Plum Rose
] as const;

export const SAVED_AVATAR_GRADIENT =
  'linear-gradient(145deg, #2563eb 0%, #4f46e5 100%)';

export function hashAvatarSeed(seed: string | number): number {
  const str = String(seed ?? '');
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

export function getAvatarGradient(seed: string | number): string {
  const idx = hashAvatarSeed(seed) % AVATAR_GRADIENT_PALETTE.length;
  return AVATAR_GRADIENT_PALETTE[idx];
}

export function getAvatarInitial(name?: string | null): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '?';
  return trimmed.slice(0, 1).toUpperCase();
}

/**
 * Resolves a user avatar URL safely:
 * - Relative `/api/v1/users/avatar/...` paths are joined against the active server URL.
 * - Only `http://`, `https://`, and local `blob:` URLs (used for pre-upload preview) are accepted.
 * - Dangerous schemes (`javascript:`, `data:`, etc.) are rejected and return `''`.
 */
export function resolveAvatarUrl(
  rawUrl?: string | null,
  serverUrlOverride?: string
): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('/api/v1/users/avatar/')) {
    const base = (serverUrlOverride ?? getServerUrl()).replace(/\/+$/, '');
    return `${base}${trimmed}`;
  }

  if (trimmed.startsWith('blob:')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}
