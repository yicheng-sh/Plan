import { reactive } from 'vue';

/**
 * Tracks active decrypted ObjectURLs by message ID so burned or revoked messages
 * immediately release browser memory via URL.revokeObjectURL, while exposing
 * reactive availability for frameless media bubble layout.
 */
const urlMap = reactive(new Map<string, string>());

export function registerMediaObjectUrl(messageId: string, objectUrl: string): void {
  const prev = urlMap.get(messageId);
  if (prev && prev !== objectUrl) {
    URL.revokeObjectURL(prev);
  }
  urlMap.set(messageId, objectUrl);
}

export function getMediaObjectUrl(messageId: string): string | undefined {
  return urlMap.get(messageId);
}

export function hasMediaObjectUrl(messageId: string): boolean {
  return urlMap.has(messageId);
}

export function revokeMediaObjectUrl(messageId: string): void {
  const existing = urlMap.get(messageId);
  if (existing) {
    URL.revokeObjectURL(existing);
    urlMap.delete(messageId);
  }
}

export function revokeAllMediaObjectUrls(): void {
  for (const url of urlMap.values()) {
    URL.revokeObjectURL(url);
  }
  urlMap.clear();
}
