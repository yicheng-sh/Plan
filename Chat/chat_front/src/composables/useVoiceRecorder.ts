import { onBeforeUnmount, ref } from 'vue';
import { logger } from '@/utils/logger';

export const MIN_VOICE_DURATION_SEC = 1;
export const MAX_VOICE_DURATION_SEC = 120;

export interface VoiceRecordingResult {
  blob: Blob;
  mime: string;
  durationSec: number;
}

export type VoiceRecorderErrorCode = 'unsupported' | 'permission_denied' | 'too_short' | 'failed';

export const PREFERRED_AUDIO_MIMES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/aac',
  'audio/x-m4a',
  'audio/ogg;codecs=opus'
] as const;

export function detectSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of PREFERRED_AUDIO_MIMES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore unsupported MIME probe exception on older WebKit builds
    }
  }
  return '';
}

export function resolveRecordedVoiceExtension(mime: string): 'm4a' | 'ogg' | 'webm' {
  if (/mp4|m4a|aac/i.test(mime)) return 'm4a';
  if (/ogg/i.test(mime)) return 'ogg';
  return 'webm';
}

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function formatVoiceTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function useVoiceRecorder(onAutoStop?: (result: VoiceRecordingResult | null, reason?: VoiceRecorderErrorCode) => void) {
  const isRecording = ref(false);
  const durationSec = ref(0);
  const isSupported = ref(isVoiceRecordingSupported());

  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let chunks: BlobPart[] = [];
  let startedAtMs = 0;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let cancelled = false;
  let stopResolver: ((result: VoiceRecordingResult | null) => void) | null = null;

  function releaseStream(): void {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    mediaRecorder = null;
    isRecording.value = false;
  }

  async function startRecording(): Promise<VoiceRecorderErrorCode | null> {
    if (isRecording.value) return null;
    if (!isVoiceRecordingSupported()) {
      return 'unsupported';
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      logger.warn('voice', 'request_mic', '获取麦克风权限失败', undefined, err);
      return 'permission_denied';
    }

    try {
      const preferredMime = detectSupportedAudioMime();
      if (preferredMime) {
        try {
          mediaRecorder = new MediaRecorder(mediaStream, { mimeType: preferredMime });
        } catch {
          mediaRecorder = new MediaRecorder(mediaStream);
        }
      } else {
        mediaRecorder = new MediaRecorder(mediaStream);
      }
      chunks = [];
      cancelled = false;
      durationSec.value = 0;
      startedAtMs = Date.now();

      mediaRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const elapsedSec = Math.round((Date.now() - startedAtMs) / 1000);
        const mime = mediaRecorder?.mimeType || preferredMime || 'audio/mp4';
        const capturedChunks = [...chunks];
        chunks = [];
        releaseStream();

        const resolver = stopResolver;
        stopResolver = null;

        if (cancelled) {
          resolver?.(null);
          return;
        }
        if (elapsedSec < MIN_VOICE_DURATION_SEC || capturedChunks.length === 0) {
          resolver?.(null);
          if (!resolver) {
            onAutoStop?.(null, 'too_short');
          }
          return;
        }

        const clampedSec = Math.min(MAX_VOICE_DURATION_SEC, elapsedSec);
        const blob = new Blob(capturedChunks, { type: mime });
        const result: VoiceRecordingResult = {
          blob,
          mime,
          durationSec: clampedSec
        };
        if (resolver) {
          resolver(result);
        } else {
          onAutoStop?.(result);
        }
      };

      mediaRecorder.start(250);
      isRecording.value = true;

      tickTimer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAtMs) / 1000);
        durationSec.value = Math.min(MAX_VOICE_DURATION_SEC, elapsed);
        if (elapsed >= MAX_VOICE_DURATION_SEC && mediaRecorder?.state === 'recording') {
          mediaRecorder.stop();
        }
      }, 250);

      logger.info('voice', 'start', '开始录制端侧加密语音条', { mime: mediaRecorder.mimeType });
      return null;
    } catch (err) {
      logger.warn('voice', 'init_recorder', '初始化录音器失败', undefined, err);
      releaseStream();
      return 'failed';
    }
  }

  function stopRecording(): Promise<VoiceRecordingResult | null> {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
      releaseStream();
      return Promise.resolve(null);
    }
    cancelled = false;
    return new Promise<VoiceRecordingResult | null>((resolve) => {
      stopResolver = resolve;
      try {
        mediaRecorder?.stop();
      } catch (err) {
        logger.warn('voice', 'stop', '停止录音异常', undefined, err);
        stopResolver = null;
        releaseStream();
        resolve(null);
      }
    });
  }

  function cancelRecording(): void {
    cancelled = true;
    chunks = [];
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {
        releaseStream();
      }
    } else {
      releaseStream();
    }
    durationSec.value = 0;
  }

  onBeforeUnmount(() => {
    cancelRecording();
  });

  return {
    isRecording,
    durationSec,
    isSupported,
    startRecording,
    stopRecording,
    cancelRecording
  };
}
