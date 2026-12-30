import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';

vi.mock('@capacitor/status-bar', () => ({
  Style: {
    Dark: 'DARK',
    Light: 'LIGHT',
    Default: 'DEFAULT'
  },
  StatusBar: {
    setStyle: vi.fn().mockResolvedValue(undefined),
    setBackgroundColor: vi.fn().mockResolvedValue(undefined)
  }
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
    minimizeApp: vi.fn().mockResolvedValue(undefined)
  }
}));
import {
  getDefaultServerConfigForEnvironment,
  IOS_SIMULATOR_DEFAULT_SERVER_HOST,
  isInsecureHttpServerUrl,
  NATIVE_DEFAULT_SERVER_HOST,
  needsNativeServerSetup,
  resetServerUrl,
  setServerUrl
} from '@/config';
import {
  detectSupportedAudioMime,
  resolveRecordedVoiceExtension
} from '@/composables/useVoiceRecorder';
import {
  decideNativeBackAction,
  getNativePlatform,
  initNativeAppBridge,
  isNativePlatform,
  syncNativeStatusBar
} from '@/utils/nativePlatform';

describe('V1.5 Stage 4 & iOS Native Shell — Capacitor native config, iOS WebKit guards & Android back priority', () => {
  beforeEach(() => {
    localStorage.clear();
    resetServerUrl();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses 10.0.2.2:8090 on Android emulator and 127.0.0.1:8090 on iOS simulator when unsaved', () => {
    const nativeCfg = getDefaultServerConfigForEnvironment(true, {
      protocol: 'https:',
      host: 'localhost'
    });
    expect(nativeCfg.http_protocol).toBe('http:');
    expect(nativeCfg.ws_protocol).toBe('ws:');
    expect(nativeCfg.http_domain).toBe(NATIVE_DEFAULT_SERVER_HOST);
    expect(nativeCfg.ws_domain).toBe(NATIVE_DEFAULT_SERVER_HOST);

    const iosCfg = getDefaultServerConfigForEnvironment(
      true,
      { protocol: 'capacitor:', host: 'localhost' },
      'ios'
    );
    expect(iosCfg.http_protocol).toBe('http:');
    expect(iosCfg.ws_protocol).toBe('ws:');
    expect(iosCfg.http_domain).toBe(IOS_SIMULATOR_DEFAULT_SERVER_HOST);
    expect(iosCfg.ws_domain).toBe(IOS_SIMULATOR_DEFAULT_SERVER_HOST);

    const webCfg = getDefaultServerConfigForEnvironment(false, {
      protocol: 'https:',
      host: 'chat.example.com'
    });
    expect(webCfg.http_protocol).toBe('https:');
    expect(webCfg.ws_protocol).toBe('wss:');
    expect(webCfg.http_domain).toBe('chat.example.com');
  });

  it('flags needsNativeServerSetup until a server URL is explicitly saved (both Android and iOS)', () => {
    expect(needsNativeServerSetup(false)).toBe(false);
    expect(needsNativeServerSetup(true)).toBe(true);

    setServerUrl('https://chat.example.com');
    expect(needsNativeServerSetup(true)).toBe(false);

    resetServerUrl();
    expect(needsNativeServerSetup(true)).toBe(true);
  });

  it('detects plaintext HTTP server URLs for LoginView security weak warning (#4)', () => {
    expect(isInsecureHttpServerUrl('http://10.0.2.2:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('http://127.0.0.1:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('http://192.168.1.50:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('192.168.1.50:8090')).toBe(true);
    expect(isInsecureHttpServerUrl('https://chat.example.com')).toBe(false);
    expect(isInsecureHttpServerUrl('https://192.168.1.50:8443')).toBe(false);
    expect(isInsecureHttpServerUrl('')).toBe(false);
    expect(isInsecureHttpServerUrl('ws://bad.example.com')).toBe(false);
  });

  it('recognizes iOS native platform, syncs StatusBar style without Android setBackgroundColor, and skips hardware backButton listener', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const getPlatformSpy = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    const setStyleMock = vi.mocked(StatusBar.setStyle).mockResolvedValue(undefined);
    const setBgMock = vi.mocked(StatusBar.setBackgroundColor).mockResolvedValue(undefined);
    const addListenerMock = vi
      .mocked(CapacitorApp.addListener)
      .mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) });
    setStyleMock.mockClear();
    setBgMock.mockClear();
    addListenerMock.mockClear();

    expect(isNativePlatform()).toBe(true);
    expect(getNativePlatform()).toBe('ios');

    await syncNativeStatusBar('dark');
    expect(setStyleMock).toHaveBeenCalledWith({ style: Style.Dark });
    expect(setBgMock).not.toHaveBeenCalled();

    await syncNativeStatusBar('light');
    expect(setStyleMock).toHaveBeenCalledWith({ style: Style.Light });
    expect(setBgMock).not.toHaveBeenCalled();

    // Verify iOS bridge registers appStateChange only (never Android-only backButton)
    const dispose = await initNativeAppBridge({
      onBackground: vi.fn(),
      onForeground: vi.fn(),
      hasExpandedCall: () => false,
      minimizeCall: vi.fn(),
      hasActiveConversation: () => false,
      exitActiveConversation: vi.fn(),
      showExitPrompt: vi.fn()
    });
    expect(addListenerMock).toHaveBeenCalledTimes(1);
    expect(addListenerMock.mock.calls[0]?.[0]).toBe('appStateChange');
    dispose();

    // Contrast with Android: setBackgroundColor IS invoked on Android
    getPlatformSpy.mockReturnValue('android');
    await syncNativeStatusBar('dark');
    expect(setBgMock).toHaveBeenCalledWith({ color: '#0f172a' });
  });

  it('falls back cleanly to audio/mp4 (.m4a) when audio/webm is unsupported on iOS WebKit', () => {
    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: (mime: string) => mime === 'audio/mp4'
    });

    expect(detectSupportedAudioMime()).toBe('audio/mp4');
    expect(resolveRecordedVoiceExtension('audio/mp4')).toBe('m4a');
    expect(resolveRecordedVoiceExtension('audio/aac')).toBe('m4a');
    expect(resolveRecordedVoiceExtension('audio/webm;codecs=opus')).toBe('webm');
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
