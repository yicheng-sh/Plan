import { reactive, ref } from 'vue';

/**
 * Tracks active decrypted ObjectURLs by message ID so burned or revoked messages
 * immediately release browser memory via URL.revokeObjectURL, while exposing
 * reactive availability for frameless media bubble layout and drawer thumbnails.
 */
const urlMap = reactive(new Map<string, string>());

/**
 * Coordinates exclusive single-stream playback across voice notes and inline videos
 * so starting a new media stream automatically pauses any previously playing one.
 */
const activePlaybackId = ref<string | null>(null);
let activePauseHandler: (() => void) | null = null;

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

export function claimActiveMediaPlayback(messageId: string, pauseFn: () => void): void {
  if (activePlaybackId.value && activePlaybackId.value !== messageId && activePauseHandler) {
    const prevPause = activePauseHandler;
    activePlaybackId.value = null;
    activePauseHandler = null;
    try {
      prevPause();
    } catch {
      // ignore detached element pause errors
    }
  }
  activePlaybackId.value = messageId;
  activePauseHandler = pauseFn;
}

export function releaseActiveMediaPlayback(messageId: string): void {
  if (activePlaybackId.value === messageId) {
    activePlaybackId.value = null;
    activePauseHandler = null;
  }
}

export function pauseActiveMediaPlayback(): void {
  if (activePauseHandler) {
    const fn = activePauseHandler;
    activePlaybackId.value = null;
    activePauseHandler = null;
    try {
      fn();
    } catch {
      // ignore detached element pause errors
    }
  }
}

export function getActiveMediaPlaybackId(): string | null {
  return activePlaybackId.value;
}

export function revokeMediaObjectUrl(messageId: string): void {
  if (activePlaybackId.value === messageId) {
    pauseActiveMediaPlayback();
  }
  const existing = urlMap.get(messageId);
  if (existing) {
    URL.revokeObjectURL(existing);
    urlMap.delete(messageId);
  }
}

export function revokeAllMediaObjectUrls(): void {
  pauseActiveMediaPlayback();
  for (const url of urlMap.values()) {
    URL.revokeObjectURL(url);
  }
  urlMap.clear();
}
