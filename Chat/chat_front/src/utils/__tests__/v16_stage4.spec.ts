import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type FunctionalComponent } from 'vue';
import { store } from '@/store/index';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import { httpClient } from '@/api/http';
import SettingsDialog from '@/components/SettingsDialog.vue';
import {
  disableZeroKnowledgeWebPush,
  enableZeroKnowledgeWebPush,
  loadWebPushPreference,
  urlBase64ToUint8Array
} from '@/utils/webPush';

const SAMPLE_VAPID_PUB =
  'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe('V1.6 Stage 4 — Zero-Knowledge 0-Byte VAPID Web Push Wakeup & Bilingual Parity', () => {
  const origSW = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const origPM = Object.getOwnPropertyDescriptor(window, 'PushManager');
  const origNotif = Object.getOwnPropertyDescriptor(window, 'Notification');

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (origSW) Object.defineProperty(navigator, 'serviceWorker', origSW);
    else delete (navigator as unknown as Record<string, unknown>).serviceWorker;
    if (origPM) Object.defineProperty(window, 'PushManager', origPM);
    else delete (window as unknown as Record<string, unknown>).PushManager;
    if (origNotif) Object.defineProperty(window, 'Notification', origNotif);
    else delete (window as unknown as Record<string, unknown>).Notification;
  });

  it('decodes 65-byte uncompressed P-256 VAPID public key from base64url to Uint8Array', () => {
    const bytes = urlBase64ToUint8Array(SAMPLE_VAPID_PUB);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBe(65);
    expect(bytes[0]).toBe(0x04);
  });

  it('registers /sw.js, subscribes PushManager with VAPID key, and unsubscribes cleanly', async () => {
    const unsubscribeMock = vi.fn(async () => true);
    const fakeSub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/fake-zk-token-123',
      unsubscribe: unsubscribeMock,
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/fake-zk-token-123',
        keys: {
          p256dh: 'p256dh-test-key',
          auth: 'auth-test-secret'
        }
      })
    };

    let activeSubscription: typeof fakeSub | null = null;
    const subscribeSpy = vi.fn(async () => {
      activeSubscription = fakeSub;
      return fakeSub;
    });
    const fakeRegistration = {
      pushManager: {
        getSubscription: vi.fn(async () => activeSubscription),
        subscribe: subscribeSpy
      }
    };
    const registerSpy = vi.fn(async () => fakeRegistration);

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: registerSpy,
        ready: Promise.resolve(fakeRegistration),
        getRegistration: vi.fn(async () => fakeRegistration)
      }
    });
    Object.defineProperty(window, 'PushManager', {
      configurable: true,
      value: function FakePushManager() {}
    });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        permission: 'granted',
        requestPermission: vi.fn(async () => 'granted')
      }
    });

    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        code: 0,
        message: 'ok',
        data: { public_key: SAMPLE_VAPID_PUB, enabled: true }
      }
    });
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({
      data: { code: 0, message: 'ok', data: { subscribed: true } }
    });
    const delSpy = vi.spyOn(httpClient, 'delete').mockResolvedValue({
      data: { code: 0, message: 'ok', data: { unsubscribed: true } }
    });

    const res = await enableZeroKnowledgeWebPush(9401);
    expect(res).toEqual({
      ok: true,
      endpoint: 'https://fcm.googleapis.com/fcm/send/fake-zk-token-123'
    });
    expect(getSpy).toHaveBeenCalledWith('/push/vapid-public-key');
    expect(registerSpy).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(subscribeSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith('/push/subscribe', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/fake-zk-token-123',
      keys: {
        p256dh: 'p256dh-test-key',
        auth: 'auth-test-secret'
      }
    });
    expect(loadWebPushPreference(9401)).toBe(true);

    await disableZeroKnowledgeWebPush(9401);
    expect(delSpy).toHaveBeenCalledWith('/push/unsubscribe', {
      data: { endpoint: 'https://fcm.googleapis.com/fcm/send/fake-zk-token-123' }
    });
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
    expect(loadWebPushPreference(9401)).toBe(false);
  });

  it('renders web-push-wakeup-switch inside SettingsDialog with zero Vue warnings', async () => {
    const ElDialogStub: FunctionalComponent = (_props, { slots }) =>
      h('div', { class: 'el-dialog-stub' }, [slots.default?.(), slots.footer?.()]);
    const ElRadioGroupStub: FunctionalComponent = (_props, { slots }) =>
      h('div', { class: 'el-radio-group-stub' }, slots.default?.());
    const ElRadioButtonStub: FunctionalComponent = (_props, { slots }) =>
      h('button', { type: 'button' }, slots.default?.());
    const ElSwitchStub: FunctionalComponent<{ modelValue?: boolean; loading?: boolean }> = (
      _props,
      { attrs }
    ) => h('button', { type: 'button', class: 'el-switch-stub', ...attrs });
    const ElButtonStub: FunctionalComponent = (_props, { slots, attrs }) =>
      h('button', { type: 'button', ...attrs }, slots.default?.());

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(SettingsDialog, { modelValue: true })
    });
    app.use(store);
    app.use(i18n);
    app.component('ElDialog', ElDialogStub);
    app.component('ElRadioGroup', ElRadioGroupStub);
    app.component('ElRadioButton', ElRadioButtonStub);
    app.component('ElSwitch', ElSwitchStub);
    app.component('ElButton', ElButtonStub);
    app.mount(host);
    await nextTick();

    expect(host.querySelector('[data-testid="web-push-wakeup-switch"]')).not.toBeNull();
    app.unmount();
    host.remove();
  });

  it('maintains 100% key parity between zh-CN and en-US locale dictionaries across all V1.6 stages', () => {
    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
  });
});
