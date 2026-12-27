import { arrayBufferToBase64, base64ToArrayBuffer } from '@/crypto/encoding';

export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024; // 50 MB default limit
export const AES_GCM_TAG_OVERHEAD_BYTES = 16;

export interface EncryptedMediaResult {
  ciphertext: Uint8Array;
  fileKeyB64: string;
  ivB64: string;
  sha256Hex: string;
}

export class MediaIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaIntegrityError';
  }
}

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('当前环境不支持 WebCrypto API');
  }
  return globalThis.crypto.subtle;
}

export function bytesToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf: ArrayBuffer =
    data instanceof Uint8Array
      ? (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
      : data;
  const digest = await getSubtle().digest('SHA-256', buf);
  return bytesToHex(digest);
}

/**
 * Encrypts raw file bytes client-side with a fresh random 256-bit AES-GCM key and 96-bit IV,
 * and computes SHA-256 over the ciphertext for integrity verification before decryption.
 */
export async function encryptMediaBytes(plaintextBytes: ArrayBuffer): Promise<EncryptedMediaResult> {
  if (plaintextBytes.byteLength === 0) {
    throw new Error('不能发送空文件');
  }
  if (plaintextBytes.byteLength + AES_GCM_TAG_OVERHEAD_BYTES > MAX_MEDIA_FILE_BYTES) {
    throw new Error('文件大小超过 50 MB 上限');
  }

  const subtle = getSubtle();
  const aesKey = await subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawKeyBuf = await subtle.exportKey('raw', aesKey);

  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);

  const encryptedBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plaintextBytes
  );
  const ciphertext = new Uint8Array(encryptedBuf);
  const digestHex = await sha256Hex(encryptedBuf);

  return {
    ciphertext,
    fileKeyB64: arrayBufferToBase64(rawKeyBuf),
    ivB64: arrayBufferToBase64(iv.buffer),
    sha256Hex: digestHex
  };
}

/**
 * Verifies SHA-256 of downloaded ciphertext bytes and decrypts using AES-256-GCM.
 */
export async function decryptMediaBytes(
  ciphertextBytes: ArrayBuffer,
  params: {
    fileKeyB64: string;
    ivB64: string;
    expectedSha256Hex: string;
  }
): Promise<ArrayBuffer> {
  const actualSha256 = await sha256Hex(ciphertextBytes);
  if (actualSha256 !== params.expectedSha256Hex.toLowerCase()) {
    throw new MediaIntegrityError('密文 SHA-256 哈希校验失败，文件可能已损坏或被篡改');
  }

  const subtle = getSubtle();
  const rawKey = base64ToArrayBuffer(params.fileKeyB64);
  const iv = new Uint8Array(base64ToArrayBuffer(params.ivB64));
  const aesKey = await subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  try {
    return await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertextBytes);
  } catch {
    throw new MediaIntegrityError('AES-256-GCM 解密认证失败，密钥不匹配或密文被篡改');
  }
}

export function isImageMime(mime: string): boolean {
  return /^image\/(png|jpeg|jpg|webp|gif)$/i.test(mime);
}

export function isAudioMime(mime: string): boolean {
  return /^audio\//i.test(mime);
}

export function formatAudioDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Optionally compresses raster images client-side on Canvas before encryption (keeping GIFs and originals untouched).
 */
export async function prepareFileForEncryption(
  file: File,
  compressImage: boolean
): Promise<{ bytes: ArrayBuffer; mime: string; name: string; size: number }> {
  if (!compressImage || !/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
    const bytes = await file.arrayBuffer();
    return {
      bytes,
      mime: file.type || 'application/octet-stream',
      name: file.name || 'file.bin',
      size: bytes.byteLength
    };
  }

  try {
    const bitmapUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = bitmapUrl;
      });

      const maxDim = 1600;
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        const bytes = await file.arrayBuffer();
        return { bytes, mime: file.type, name: file.name, size: bytes.byteLength };
      }
      ctx.drawImage(img, 0, 0, width, height);

      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', 0.82)
      );
      let chosenBlob: Blob | null =
        webpBlob && webpBlob.type === 'image/webp' && webpBlob.size < file.size ? webpBlob : null;
      let chosenMime = 'image/webp';
      let chosenExt = 'webp';

      if (!chosenBlob) {
        const jpegBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.84)
        );
        if (jpegBlob && jpegBlob.size < file.size) {
          chosenBlob = jpegBlob;
          chosenMime = 'image/jpeg';
          chosenExt = 'jpg';
        }
      }

      if (!chosenBlob) {
        const bytes = await file.arrayBuffer();
        return { bytes, mime: file.type, name: file.name, size: bytes.byteLength };
      }

      const bytes = await chosenBlob.arrayBuffer();
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
      return {
        bytes,
        mime: chosenMime,
        name: `${baseName}.${chosenExt}`,
        size: bytes.byteLength
      };
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  } catch {
    const bytes = await file.arrayBuffer();
    return {
      bytes,
      mime: file.type || 'application/octet-stream',
      name: file.name || 'image.bin',
      size: bytes.byteLength
    };
  }
}
