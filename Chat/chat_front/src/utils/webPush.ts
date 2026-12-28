import {
  fetchVapidPublicKey,
  subscribeWebPushApi,
  unsubscribeWebPushApi
} from '@/api/push';
import { getServerUrl } from '@/config';
import { hashServerUrlScope } from '@/db/index';
import { requestDesktopNotificationPermission } from '@/utils/notification';
import { logger } from '@/utils/logger';

function pushPrefStorageKey(userId?: number | null): string {
  const scope = hashServerUrlScope(getServerUrl());
  return userId ? `chat_web_push_v1_u${userId}_${scope}` : `chat_web_push_v1_${scope}`;
}

export function loadWebPushPreference(userId?: number | null): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(pushPrefStorageKey(userId)) === '1';
}

export function saveWebPushPreference(enabled: boolean, userId?: number | null): void {
  if (typeof localStorage === 'undefined') return;
  const key = pushPrefStorageKey(userId);
  if (enabled) {
    localStorage.setItem(key, '1');
  } else {
    localStorage.removeItem(key);
  }
}

/**
 * Converts a base64url-encoded 65-byte uncompressed P-256 VAPID public key
 * into a `Uint8Array` suitable for `PushManager.subscribe({ applicationServerKey })`.
 */
export function urlBase64ToUint8Array(base64UrlString: string): Uint8Array<ArrayBuffer> {
  const trimmed = base64UrlString.trim();
  const padding = '='.repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

export type EnableWebPushResult =
  | { ok: true; endpoint: string }
  | { ok: false; reason: 'unsupported' | 'denied' | 'server_disabled' | 'error' };

export async function enableZeroKnowledgeWebPush(
  userId?: number | null
): Promise<EnableWebPushResult> {
  if (!isWebPushSupported()) {
    saveWebPushPreference(false, userId);
    return { ok: false, reason: 'unsupported' };
  }

  const perm = await requestDesktopNotificationPermission();
  if (perm === 'unsupported') {
    saveWebPushPreference(false, userId);
    return { ok: false, reason: 'unsupported' };
  }
  if (perm !== 'granted') {
    saveWebPushPreference(false, userId);
    return { ok: false, reason: 'denied' };
  }

  try {
    const vapid = await fetchVapidPublicKey();
    if (!vapid.enabled || !vapid.public_key) {
      saveWebPushPreference(false, userId);
      return { ok: false, reason: 'server_disabled' };
    }

    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid.public_key)
      });
    }

    const json = subscription.toJSON();
    const endpoint = (json.endpoint ?? subscription.endpoint ?? '').trim();
    if (!endpoint) {
      throw new Error('Empty PushSubscription endpoint');
    }

    await subscribeWebPushApi({
      endpoint,
      keys: {
        p256dh: json.keys?.p256dh ?? '',
        auth: json.keys?.auth ?? ''
      }
    });

    saveWebPushPreference(true, userId);
    logger.info('push', 'enable_web_push', '已开启零知识后台离线唤醒推送', { user_id: userId });
    return { ok: true, endpoint };
  } catch (err) {
    saveWebPushPreference(false, userId);
    logger.warn('push', 'enable_web_push', '开启零知识后台离线唤醒推送失败', { user_id: userId }, err);
    return { ok: false, reason: 'error' };
  }
}

export async function disableZeroKnowledgeWebPush(
  userId?: number | null,
  options?: { notifyServer?: boolean }
): Promise<void> {
  const notifyServer = options?.notifyServer ?? true;
  saveWebPushPreference(false, userId);
  if (!isWebPushSupported()) return;

  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) return;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    const endpoint = subscription.endpoint;
    if (notifyServer && endpoint) {
      await unsubscribeWebPushApi(endpoint).catch((err) => {
        logger.warn('push', 'unsubscribe_api', '向服务端注销 Web Push 端点失败', undefined, err);
      });
    }
    await subscription.unsubscribe().catch(() => false);
    logger.info('push', 'disable_web_push', '已关闭零知识后台离线唤醒推送', { user_id: userId });
  } catch (err) {
    logger.warn('push', 'disable_web_push', '清理本地 Web Push 订阅状态失败', { user_id: userId }, err);
  }
}
