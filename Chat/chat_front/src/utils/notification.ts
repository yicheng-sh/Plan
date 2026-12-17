import { i18n } from '@/i18n/index';
import type { MessageContentType } from '@/types/message';
import { logger } from '@/utils/logger';

export interface NotificationSettings {
  desktopEnabled: boolean;
  soundEnabled: boolean;
}

const STORAGE_KEY = 'chat_privacy_notification_v1';

const DEFAULT_SETTINGS: NotificationSettings = {
  desktopEnabled: false,
  soundEnabled: false
};

export function loadNotificationSettings(): NotificationSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<NotificationSettings>;
    return {
      desktopEnabled: Boolean(parsed.desktopEnabled),
      soundEnabled: Boolean(parsed.soundEnabled)
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveNotificationSettings(next: NotificationSettings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        desktopEnabled: Boolean(next.desktopEnabled),
        soundEnabled: Boolean(next.soundEnabled)
      })
    );
  } catch (err) {
    logger.warn('notification', 'save_settings', '保存桌面通知配置失败', undefined, err);
  }
}

export interface NotificationTriggerContext {
  settings: NotificationSettings;
  isDocumentHidden: boolean;
  isWindowFocused: boolean;
  isConversationMuted: boolean;
  contentType: MessageContentType;
}

export interface NotificationDecision {
  notifyDesktop: boolean;
  playSound: boolean;
}

/**
 * Pure testable privacy notification gate:
 * Triggers only when the app is in background or unfocused, conversation is NOT muted,
 * and the incoming frame is a real user message (not system / burn_timer_update / edit).
 */
export function shouldTriggerPrivacyNotification(ctx: NotificationTriggerContext): NotificationDecision {
  if (ctx.isConversationMuted) {
    return { notifyDesktop: false, playSound: false };
  }
  if (
    ctx.contentType === 'system' ||
    ctx.contentType === 'burn_timer_update' ||
    ctx.contentType === 'edit' ||
    ctx.contentType === 'reaction'
  ) {
    return { notifyDesktop: false, playSound: false };
  }

  const isInBackground = ctx.isDocumentHidden || !ctx.isWindowFocused;
  if (!isInBackground) {
    return { notifyDesktop: false, playSound: false };
  }

  return {
    notifyDesktop: ctx.settings.desktopEnabled,
    playSound: ctx.settings.soundEnabled
  };
}

/**
 * Strict zero-leak notification payload:
 * Never accepts or includes sender nickname, username, or message plaintext.
 */
export function buildPrivacyNotificationPayload(): { title: string; body: string } {
  const t = i18n.global.t as (key: string) => string;
  return {
    title: t('notification.title'),
    body: t('notification.body')
  };
}

export function isDesktopNotificationSupported(): boolean {
  return typeof window !== 'undefined' && typeof Notification !== 'undefined';
}

export async function requestDesktopNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isDesktopNotificationSupported()) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    return await Notification.requestPermission();
  } catch (err) {
    logger.warn('notification', 'request_permission', '请求桌面通知权限失败', undefined, err);
    return 'denied';
  }
}

export function playSubtleNotificationChime(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);

    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
    osc.onended = () => {
      void ctx.close();
    };
  } catch (err) {
    logger.warn('notification', 'play_chime', '播放提示音失败', undefined, err);
  }
}

export function triggerIncomingPrivacyAlert(params: {
  isConversationMuted: boolean;
  contentType: MessageContentType;
}): NotificationDecision {
  const settings = loadNotificationSettings();
  const isDocumentHidden = typeof document !== 'undefined' ? document.hidden : false;
  const isWindowFocused =
    typeof document !== 'undefined' && typeof document.hasFocus === 'function'
      ? document.hasFocus()
      : true;

  const decision = shouldTriggerPrivacyNotification({
    settings,
    isDocumentHidden,
    isWindowFocused,
    isConversationMuted: params.isConversationMuted,
    contentType: params.contentType
  });

  if (decision.notifyDesktop && isDesktopNotificationSupported() && Notification.permission === 'granted') {
    try {
      const payload = buildPrivacyNotificationPayload();
      const n = new Notification(payload.title, {
        body: payload.body,
        tag: 'cipherchat-encrypted-message',
        silent: !decision.playSound
      });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch (err) {
      logger.warn('notification', 'show', '弹出隐私桌面通知失败', undefined, err);
    }
  }

  if (decision.playSound) {
    playSubtleNotificationChime();
  }

  return decision;
}
