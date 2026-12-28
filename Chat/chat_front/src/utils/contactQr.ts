import QRCode from 'qrcode';

export const CONTACT_QR_SCHEME = 'cipherchat://contact';
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

interface MinimalBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): MinimalBarcodeDetector;
}

function getBarcodeDetectorCtor(): BarcodeDetectorConstructor | null {
  if (typeof globalThis === 'undefined') return null;
  const candidate = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorConstructor })
    .BarcodeDetector;
  return typeof candidate === 'function' ? candidate : null;
}

export function isQrBarcodeDetectorSupported(): boolean {
  return getBarcodeDetectorCtor() !== null;
}

/**
 * Builds a canonical CipherChat friend-card URI for a valid username.
 */
export function buildContactQrUri(username: string): string {
  const clean = username.trim();
  if (!USERNAME_PATTERN.test(clean)) {
    throw new Error('Invalid username for QR contact card');
  }
  return `${CONTACT_QR_SCHEME}?u=${encodeURIComponent(clean)}`;
}

/**
 * Parses a scanned QR payload, `cipherchat://contact?u=...` URI, `@username`, or raw username.
 * Returns normalized exact username or `null` if invalid.
 */
export function parseContactQrInput(raw: string): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;

  if (trimmed.toLowerCase().startsWith('cipherchat://') || /^https?:\/\//i.test(trimmed)) {
    try {
      const normalizedUrl = trimmed.replace(/^cipherchat:\/\//i, 'https://cipherchat.local/');
      const url = new URL(normalizedUrl);
      const paramUser = (url.searchParams.get('u') || url.searchParams.get('username') || '').trim();
      if (USERNAME_PATTERN.test(paramUser)) {
        return paramUser;
      }
      const tail = url.pathname.split('/').filter(Boolean).pop() ?? '';
      if (USERNAME_PATTERN.test(tail)) {
        return tail;
      }
    } catch {
      return null;
    }
    return null;
  }

  const stripped = trimmed.startsWith('@') ? trimmed.slice(1).trim() : trimmed;
  return USERNAME_PATTERN.test(stripped) ? stripped : null;
}

/**
 * Generates a crisp PNG DataURL QR code for adding `username` on CipherChat.
 */
export async function generateContactQrDataUrl(username: string): Promise<string> {
  const uri = buildContactQrUri(username);
  return QRCode.toDataURL(uri, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff'
    }
  });
}

/**
 * Decodes a QR image File/Blob locally using native BarcodeDetector when available.
 */
export async function decodeQrFromImageBlob(blob: Blob): Promise<string | null> {
  const Ctor = getBarcodeDetectorCtor();
  if (!Ctor || typeof createImageBitmap !== 'function') {
    return null;
  }
  const detector = new Ctor({ formats: ['qr_code'] });
  const bitmap = await createImageBitmap(blob);
  try {
    const results = await detector.detect(bitmap);
    for (const hit of results) {
      const parsed = parseContactQrInput(hit.rawValue ?? '');
      if (parsed) return parsed;
    }
    return null;
  } finally {
    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

/**
 * Detects a CipherChat username QR from a live `<video>` element frame.
 */
export async function detectQrFromVideoFrame(video: HTMLVideoElement): Promise<string | null> {
  const Ctor = getBarcodeDetectorCtor();
  if (!Ctor || video.readyState < 2) {
    return null;
  }
  const detector = new Ctor({ formats: ['qr_code'] });
  const results = await detector.detect(video);
  for (const hit of results) {
    const parsed = parseContactQrInput(hit.rawValue ?? '');
    if (parsed) return parsed;
  }
  return null;
}
