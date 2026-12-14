import { beforeEach, describe, expect, it } from 'vitest';
import {
  APP_CONFIG,
  getApiBaseUrl,
  getServerUrl,
  getWsBaseUrl,
  normalizeServerUrl,
  resetServerUrl,
  setServerUrl
} from '@/config';
import { logger, setLogSink, type LogRecord } from '@/utils/logger';
import { tokenStorage } from '@/api/http';

describe('Module 1: APP_CONFIG dynamic Server URL', () => {
  beforeEach(() => {
    localStorage.clear();
    resetServerUrl();
  });

  it('normalizes valid http and https server URLs', () => {
    expect(normalizeServerUrl('https://chat.example.com/')).toBe('https://chat.example.com');
    expect(normalizeServerUrl('127.0.0.1:8090')).toBe('http://127.0.0.1:8090');
    expect(normalizeServerUrl('http://localhost:8090/some/path')).toBe('http://localhost:8090');
  });

  it('rejects empty or invalid server URLs', () => {
    expect(() => normalizeServerUrl('')).toThrow();
    expect(() => normalizeServerUrl('ftp://example.com')).toThrow();
  });

  it('updates APP_CONFIG and persists to localStorage', () => {
    const saved = setServerUrl('https://secure.chat.local:8443');
    expect(saved).toBe('https://secure.chat.local:8443');
    expect(getServerUrl()).toBe('https://secure.chat.local:8443');
    expect(getApiBaseUrl()).toBe('https://secure.chat.local:8443/api/v1');
    expect(getWsBaseUrl()).toBe('wss://secure.chat.local:8443/ws');
    expect(APP_CONFIG.http_protocol).toBe('https:');
    expect(APP_CONFIG.ws_protocol).toBe('wss:');
    expect(localStorage.getItem('chat_server_url')).toBe('https://secure.chat.local:8443');
  });
});

describe('Module 1: logger and tokenStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    setLogSink(null);
  });

  it('emits structured records through logger', () => {
    const records: LogRecord[] = [];
    setLogSink((rec) => records.push(rec));

    logger.warn('auth', 'login', '登录失败测试', { username: 'alice' }, new Error('bad creds'));
    expect(records).toHaveLength(1);
    expect(records[0].level).toBe('warn');
    expect(records[0].module).toBe('auth');
    expect(records[0].op).toBe('login');
    expect(records[0].err).toBe('bad creds');
  });

  it('stores and clears JWT token pairs', () => {
    tokenStorage.setTokens({
      access_token: 'acc-1',
      refresh_token: 'ref-1',
      expires_in: 1800
    });
    expect(tokenStorage.getAccessToken()).toBe('acc-1');
    expect(tokenStorage.getRefreshToken()).toBe('ref-1');

    tokenStorage.clearTokens();
    expect(tokenStorage.getAccessToken()).toBeNull();
    expect(tokenStorage.getRefreshToken()).toBeNull();
  });
});
