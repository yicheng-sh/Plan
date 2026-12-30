import { Capacitor } from '@capacitor/core';

const SERVER_URL_STORAGE_KEY = 'chat_server_url';
export const NATIVE_DEFAULT_SERVER_HOST = '10.0.2.2:8090';
export const IOS_SIMULATOR_DEFAULT_SERVER_HOST = '127.0.0.1:8090';

export interface AppConfigState {
  http_protocol: 'http:' | 'https:';
  ws_protocol: 'ws:' | 'wss:';
  http_domain: string;
  ws_domain: string;
  timeout: number;
}

export function getDefaultServerConfigForEnvironment(
  nativePlatform: boolean,
  browserLocation?: { protocol: string; host: string } | null,
  platform?: string
): AppConfigState {
  if (nativePlatform) {
    const defaultHost =
      platform === 'ios' ? IOS_SIMULATOR_DEFAULT_SERVER_HOST : NATIVE_DEFAULT_SERVER_HOST;
    return {
      http_protocol: 'http:',
      ws_protocol: 'ws:',
      http_domain: defaultHost,
      ws_domain: defaultHost,
      timeout: 15000
    };
  }
  if (browserLocation && browserLocation.host) {
    const isHttps = browserLocation.protocol === 'https:';
    return {
      http_protocol: isHttps ? 'https:' : 'http:',
      ws_protocol: isHttps ? 'wss:' : 'ws:',
      http_domain: browserLocation.host,
      ws_domain: browserLocation.host,
      timeout: 15000
    };
  }
  return {
    http_protocol: 'http:',
    ws_protocol: 'ws:',
    http_domain: '127.0.0.1:8090',
    ws_domain: '127.0.0.1:8090',
    timeout: 15000
  };
}

function detectNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function detectPlatformName(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

function getBrowserDefaults(): AppConfigState {
  const loc = typeof window !== 'undefined' && window.location ? window.location : null;
  return getDefaultServerConfigForEnvironment(detectNativePlatform(), loc, detectPlatformName());
}

export function hasSavedServerUrl(): boolean {
  if (typeof localStorage === 'undefined') return false;
  const saved = localStorage.getItem(SERVER_URL_STORAGE_KEY);
  return Boolean(saved && saved.trim().length > 0);
}

/**
 * On native mobile builds (Capacitor), window.location.host is "localhost" inside WebView.
 * Require the user to confirm or enter their self-hosted server URL before first login.
 */
export function needsNativeServerSetup(isNativeOverride?: boolean): boolean {
  const isNative = isNativeOverride ?? detectNativePlatform();
  return isNative && !hasSavedServerUrl();
}

/**
 * Returns true when the entered server URL resolves to plaintext HTTP (`http://`).
 * Self-hosted LAN/emulator nodes may use HTTP for local testing, while production
 * deployments should sit behind an HTTPS/WSS reverse proxy.
 */
export function isInsecureHttpServerUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const normalized = normalizeServerUrl(trimmed);
    return normalized.startsWith('http://');
  } catch {
    return false;
  }
}

/**
 * Normalize a user-entered Server URL into origin form (e.g. "https://chat.example.com").
 * Throws Error when URL is invalid or protocol is not http/https.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('服务器地址不能为空');
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const withProtocol = hasScheme ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('服务器地址格式无效，请输入如 https://chat.example.com');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议');
  }
  if (!parsed.host) {
    throw new Error('服务器地址缺少主机名');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function applyUrlToConfig(target: AppConfigState, serverUrl: string): void {
  const parsed = new URL(serverUrl);
  const isHttps = parsed.protocol === 'https:';
  target.http_protocol = isHttps ? 'https:' : 'http:';
  target.ws_protocol = isHttps ? 'wss:' : 'ws:';
  target.http_domain = parsed.host;
  target.ws_domain = parsed.host;
}

function createAppConfig(): AppConfigState {
  const cfg = getBrowserDefaults();
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (saved) {
      try {
        const normalized = normalizeServerUrl(saved);
        applyUrlToConfig(cfg, normalized);
      } catch {
        localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      }
    }
  }
  return cfg;
}

/**
 * 唯一前端配置源（遵循 AGENTS.md 约定）
 */
export const APP_CONFIG: AppConfigState = createAppConfig();

export function getServerUrl(): string {
  return `${APP_CONFIG.http_protocol}//${APP_CONFIG.http_domain}`;
}

export function getApiBaseUrl(): string {
  return `${getServerUrl()}/api/v1`;
}

export function getWsBaseUrl(): string {
  return `${APP_CONFIG.ws_protocol}//${APP_CONFIG.ws_domain}/ws`;
}

export function setServerUrl(rawUrl: string): string {
  const normalized = normalizeServerUrl(rawUrl);
  applyUrlToConfig(APP_CONFIG, normalized);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
  }
  return normalized;
}

export function resetServerUrl(): string {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(SERVER_URL_STORAGE_KEY);
  }
  const defaults = getBrowserDefaults();
  APP_CONFIG.http_protocol = defaults.http_protocol;
  APP_CONFIG.ws_protocol = defaults.ws_protocol;
  APP_CONFIG.http_domain = defaults.http_domain;
  APP_CONFIG.ws_domain = defaults.ws_domain;
  APP_CONFIG.timeout = defaults.timeout;
  return getServerUrl();
}
