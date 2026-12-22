import { beforeEach, describe, expect, it } from 'vitest';
import {
  getDefaultServerConfigForEnvironment,
  isInsecureHttpServerUrl,
  NATIVE_DEFAULT_SERVER_HOST,
  needsNativeServerSetup,
  resetServerUrl,
  setServerUrl
} from '@/config';
import { decideNativeBackAction } from '@/utils/nativePlatform';

describe('V1.5 Stage 4 — Capacitor native config & Android back priority', () => {
  beforeEach(() => {
    localStorage.clear();
    resetServerUrl();
  });

  it('uses 10.0.2.2:8090 instead of WebView localhost on native platform when unsaved', () => {
    const nativeCfg = getDefaultServerConfigForEnvironment(true, {
      protocol: 'https:',
      host: 'localhost'
    });
    expect(nativeCfg.http_protocol).toBe('http:');
    expect(nativeCfg.ws_protocol).toBe('ws:');
    expect(nativeCfg.http_domain).toBe(NATIVE_DEFAULT_SERVER_HOST);
    expect(nativeCfg.ws_domain).toBe(NATIVE_DEFAULT_SERVER_HOST);

    const webCfg = getDefaultServerConfigForEnvironment(false, {
      protocol: 'https:',
      host: 'chat.example.com'
    });
    expect(webCfg.http_protocol).toBe('https:');
    expect(webCfg.ws_protocol).toBe('wss:');
    expect(webCfg.http_domain).toBe('chat.example.com');
  });

  it('flags needsNativeServerSetup until a server URL is explicitly saved', () => {
    expect(needsNativeServerSetup(false)).toBe(false);
    expect(needsNativeServerSetup(true)).toBe(true);

    setServerUrl('https://chat.example.com');
    expect(needsNativeServerSetup(true)).toBe(false);

    resetServerUrl();
    expect(needsNativeServerSetup(true)).toBe(true);
  });

  it('detects plaintext HTTP server URLs for LoginView security weak warning (#4)', () => {
    expect(isInsecureHttpServerUrl('http://10.0.2.2:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('http://192.168.1.50:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('192.168.1.50:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('https://chat.example.com')).toBe(false);
    expect(isInsecureHttpServerUrl('https://192.168.1.50:8443')).toBe(false);
    expect(isInsecureHttpServerUrl('')).toBe(false);
    expect(isInsecureHttpServerUrl('ws://bad.example.com')).toBe(false);
  });

  it('enforces exact Android hardware back button priority chain', () => {
    // 1. Expanded call always minimizes first
    expect(
      decideNativeBackAction({
        hasExpandedCall: true,
        consumedByOverlayOrSelection: true,
        hasActiveConversation: true,
        nowMs: 5000,
        lastBackPressAtMs: 4500
      })
    ).toBe('minimize-call');

    // 2. Open modal / drawer / multi-select is consumed before leaving conversation
    expect(
      decideNativeBackAction({
        hasExpandedCall: false,
        consumedByOverlayOrSelection: true,
        hasActiveConversation: true,
        nowMs: 5000,
        lastBackPressAtMs: 4500
      })
    ).toBe('consumed');

    // 3. Active conversation returns to sidebar
    expect(
      decideNativeBackAction({
        hasExpandedCall: false,
        consumedByOverlayOrSelection: false,
        hasActiveConversation: true,
        nowMs: 5000,
        lastBackPressAtMs: 4500
      })
    ).toBe('back-to-list');

    // 4. First press on sidebar prompts user instead of killing app
    expect(
      decideNativeBackAction({
        hasExpandedCall: false,
        consumedByOverlayOrSelection: false,
        hasActiveConversation: false,
        nowMs: 5000,
        lastBackPressAtMs: 0
      })
    ).toBe('prompt-exit');

    // 5. Second press within 2s minimizes app cleanly
    expect(
      decideNativeBackAction({
        hasExpandedCall: false,
        consumedByOverlayOrSelection: false,
        hasActiveConversation: false,
        nowMs: 6500,
        lastBackPressAtMs: 5000
      })
    ).toBe('minimize-app');

    // 6. Expired press (>2s) prompts again instead of minimizing
    expect(
      decideNativeBackAction({
        hasExpandedCall: false,
        consumedByOverlayOrSelection: false,
        hasActiveConversation: false,
        nowMs: 8001,
        lastBackPressAtMs: 5000
      })
    ).toBe('prompt-exit');
  });
});
