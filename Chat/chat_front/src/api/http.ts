import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { APP_CONFIG, getApiBaseUrl } from '@/config';
import type { ApiEnvelope, TokenPair } from '@/types/auth';
import { logger } from '@/utils/logger';

const ACCESS_TOKEN_KEY = 'chat_access_token';
const REFRESH_TOKEN_KEY = 'chat_refresh_token';

export interface AuthTokenStorage {
  getAccessToken(): string | null;
  getRefreshToken(): string | null;
  setTokens(pair: TokenPair): void;
  clearTokens(): void;
}

export const tokenStorage: AuthTokenStorage = {
  getAccessToken(): string | null {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(ACCESS_TOKEN_KEY) : null;
  },
  getRefreshToken(): string | null {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(REFRESH_TOKEN_KEY) : null;
  },
  setTokens(pair: TokenPair): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACCESS_TOKEN_KEY, pair.access_token);
      localStorage.setItem(REFRESH_TOKEN_KEY, pair.refresh_token);
    }
  },
  clearTokens(): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(ACCESS_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    }
  }
};

type AuthExpiredHandler = () => void;
let authExpiredHandler: AuthExpiredHandler | null = null;

export function setAuthExpiredHandler(handler: AuthExpiredHandler | null): void {
  authExpiredHandler = handler;
}

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

interface TokenRefreshResult {
  token: string | null;
  authRejected: boolean;
}

let refreshInFlight: Promise<TokenRefreshResult> | null = null;

async function performTokenRefresh(): Promise<TokenRefreshResult> {
  const refreshToken = tokenStorage.getRefreshToken();
  if (!refreshToken) {
    return { token: null, authRejected: true };
  }
  try {
    const res = await axios.post<ApiEnvelope<TokenPair>>(
      `${getApiBaseUrl()}/auth/refresh`,
      { refresh_token: refreshToken },
      { timeout: APP_CONFIG.timeout }
    );
    const pair = res.data?.data;
    if (pair?.access_token && pair?.refresh_token) {
      tokenStorage.setTokens(pair);
      logger.info('http', 'refresh_token', '访问令牌自动刷新成功');
      return { token: pair.access_token, authRejected: false };
    }
    return { token: null, authRejected: true };
  } catch (err) {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    const authRejected = status === 401 || status === 403;
    logger.warn(
      'http',
      'refresh_token',
      authRejected ? '刷新访问令牌被服务端拒绝，需要重新登录' : '刷新访问令牌时网络或服务暂不可用，保留本地令牌',
      { status },
      err
    );
    return { token: null, authRejected };
  }
}

async function refreshAccessTokenDetailed(): Promise<TokenRefreshResult> {
  if (!refreshInFlight) {
    refreshInFlight = performTokenRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/**
 * Single-flight JWT access token refresh shared by HTTP 401 interceptor and WebSocket reconnect.
 */
export async function refreshAccessToken(): Promise<string | null> {
  const result = await refreshAccessTokenDetailed();
  return result.token;
}

function isPublicAuthPath(url?: string): boolean {
  if (!url) return false;
  return (
    url.includes('/auth/login') ||
    url.includes('/auth/register') ||
    url.includes('/auth/refresh') ||
    url.includes('/health')
  );
}

export function createHttpClient(): AxiosInstance {
  const instance = axios.create({
    timeout: APP_CONFIG.timeout,
    headers: {
      'Content-Type': 'application/json'
    }
  });

  instance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
    if (!config.baseURL) {
      config.baseURL = getApiBaseUrl();
    }
    config.timeout = APP_CONFIG.timeout;

    const accessToken = tokenStorage.getAccessToken();
    if (accessToken && !isPublicAuthPath(config.url)) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      config.headers.delete('Content-Type');
    }
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (error: AxiosError<ApiEnvelope<unknown>>) => {
      const originalConfig = error.config as RetryableRequestConfig | undefined;
      const status = error.response?.status;

      if (status === 401 && originalConfig && !originalConfig._retry && !isPublicAuthPath(originalConfig.url)) {
        originalConfig._retry = true;

        const refreshResult = await refreshAccessTokenDetailed();
        if (refreshResult.token) {
          originalConfig.headers.Authorization = `Bearer ${refreshResult.token}`;
          return instance.request(originalConfig);
        }

        if (refreshResult.authRejected) {
          tokenStorage.clearTokens();
          if (authExpiredHandler) {
            authExpiredHandler();
          }
          return Promise.reject(error);
        }

        return Promise.reject(new Error('网络波动导致刷新登录态暂未成功，请稍后重试'));
      }

      return Promise.reject(error);
    }
  );

  return instance;
}

export const httpClient: AxiosInstance = createHttpClient();

export function extractApiErrorMessage(err: unknown, fallback = '请求失败，请检查网络连接'): string {
  if (axios.isAxiosError(err)) {
    const serverMsg = (err.response?.data as Partial<ApiEnvelope<unknown>> | undefined)?.message;
    if (serverMsg && typeof serverMsg === 'string') {
      return serverMsg;
    }
    if (err.code === 'ECONNABORTED') {
      return '请求超时，请检查服务器是否可达';
    }
    if (!err.response) {
      return '无法连接到服务器，请确认 Server URL 是否正确';
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
