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

export const AVATAR_ACCEPTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp'
] as const;

export const AVATAR_TARGET_SIZE = 256;
export const AVATAR_MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const AVATAR_MAX_SOURCE_BYTES = 20 * 1024 * 1024;

export interface AvatarCropResult {
  blob: Blob;
  filename: string;
  mime: string;
}

export function validateAvatarSourceFile(file: File): {
  valid: boolean;
  reason?: 'empty' | 'type' | 'size';
} {
  if (!file || file.size <= 0) {
    return { valid: false, reason: 'empty' };
  }
  if (file.size > AVATAR_MAX_SOURCE_BYTES) {
    return { valid: false, reason: 'size' };
  }
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const mimeOk = (AVATAR_ACCEPTED_MIME_TYPES as readonly string[]).includes(mime);
  const extOk =
    !mime &&
    (name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.png') || name.endsWith('.webp'));
  if (!mimeOk && !extOk) {
    return { valid: false, reason: 'type' };
  }
  return { valid: true };
}

export function computeCenterSquareCrop(
  width: number,
  height: number
): { sx: number; sy: number; side: number } {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const side = Math.min(safeW, safeH);
  const sx = Math.floor((safeW - side) / 2);
  const sy = Math.floor((safeH - side) / 2);
  return { sx, sy, side };
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode avatar image'));
    img.src = src;
  });
}

/**
 * Center-crops an image file into a 256×256 square using Canvas and compresses it to WebP (fallback JPEG) at quality 0.86.
 * Always revokes any temporary ObjectURL in `finally` to prevent memory leaks.
 */
export async function cropAndCompressAvatar(
  file: File,
  targetSize = AVATAR_TARGET_SIZE,
  quality = 0.86
): Promise<AvatarCropResult> {
  const check = validateAvatarSourceFile(file);
  if (!check.valid) {
    throw new Error(check.reason ?? 'type');
  }

  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(tempUrl);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    const { sx, sy, side } = computeCenterSquareCrop(naturalW, naturalH);

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    let mime = 'image/webp';
    let filename = 'avatar.webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      mime = 'image/jpeg';
      filename = 'avatar.jpg';
    }

    if (!blob || blob.size === 0) {
      throw new Error('Avatar encoding failed');
    }
    if (blob.size > AVATAR_MAX_UPLOAD_BYTES) {
      throw new Error('size');
    }

    return { blob, filename, mime };
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}
