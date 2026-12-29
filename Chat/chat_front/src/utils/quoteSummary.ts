import { formatAudioDuration } from '@/crypto/mediaCrypto';
import type { LocalMessage } from '@/types/message';

type TranslateFn = (key: string, params?: Record<string, unknown>) => string;

/**
 * Produces a clean, human-readable quote/reply snippet for any message type
 * without leaking internal technical filenames (e.g. `voice_1735451293.webm`).
 */
export function formatMessageQuoteSummary(
  target: LocalMessage | null | undefined,
  t: TranslateFn
): string {
  if (!target) return t('chat.origMsgDeleted');
  if (target.status === 'revoked') return t('chat.origMsgRevoked');

  const cleanText = (target.plaintextPayload.text || '').replace(/\s+/g, ' ').trim();
  const media = target.plaintextPayload.media;

  if (target.contentType === 'image') {
    const tag = target.isViewOnce
      ? t('system.previewViewOnceImage')
      : t('system.previewImage');
    return cleanText ? `${tag} ${cleanText.slice(0, 48)}` : tag;
  }

  if (target.contentType === 'video') {
    const dur = media?.duration_sec ? ` ${formatAudioDuration(media.duration_sec)}` : '';
    const tag = `${t('system.previewVideo')}${dur}`;
    return cleanText ? `${tag} ${cleanText.slice(0, 44)}` : tag;
  }

  if (target.contentType === 'audio') {
    return t('system.previewVoice', {
      duration: formatAudioDuration(media?.duration_sec ?? 0)
    });
  }

  if (target.contentType === 'file') {
    return t('system.previewFile', { name: media?.name || '' }).trim();
  }

  return cleanText.slice(0, 64);
}

export interface SwipeReplySample {
  offsetPx: number;
  armed: boolean;
}

const SWIPE_ARM_THRESHOLD_PX = 40;
const SWIPE_MAX_OFFSET_PX = 58;

/**
 * Rubber-band horizontal damping for mobile touch Swipe-to-Reply (leftward swipe).
 */
export function computeSwipeReplyOffset(deltaX: number): SwipeReplySample {
  if (!Number.isFinite(deltaX) || deltaX >= 0) {
    return { offsetPx: 0, armed: false };
  }
  const abs = Math.abs(deltaX);
  const damped =
    abs <= SWIPE_ARM_THRESHOLD_PX
      ? abs
      : SWIPE_ARM_THRESHOLD_PX + (abs - SWIPE_ARM_THRESHOLD_PX) * 0.28;
  const clamped = Math.min(SWIPE_MAX_OFFSET_PX, Math.round(damped));
  return {
    offsetPx: -clamped,
    armed: clamped >= SWIPE_ARM_THRESHOLD_PX
  };
}
