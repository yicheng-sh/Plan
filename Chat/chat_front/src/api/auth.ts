import axios from 'axios';
import { APP_CONFIG, normalizeServerUrl } from '@/config';
import { httpClient } from '@/api/http';
import type {
  ApiEnvelope,
  AuthResponse,
  ChangePasswordPayload,
  HealthResponse,
  LoginPayload,
  RegisterPayload,
  TokenPair
} from '@/types/auth';

export async function probeServerHealth(serverUrl: string): Promise<HealthResponse> {
  const normalized = normalizeServerUrl(serverUrl);
  const res = await axios.get<ApiEnvelope<HealthResponse>>(`${normalized}/api/v1/health`, {
    timeout: Math.min(APP_CONFIG.timeout, 8000)
  });
  if (res.data?.code !== 0 || res.data?.data?.status !== 'ok') {
    throw new Error('服务器健康检查返回异常');
  }
  return res.data.data;
}

export async function registerAccount(payload: RegisterPayload): Promise<AuthResponse> {
  const res = await httpClient.post<ApiEnvelope<AuthResponse>>('/auth/register', payload);
  return res.data.data;
}

export async function loginAccount(payload: LoginPayload): Promise<AuthResponse> {
  const res = await httpClient.post<ApiEnvelope<AuthResponse>>('/auth/login', payload);
  return res.data.data;
}

export interface ChangePasswordResponse {
  updated: boolean;
  tokens?: TokenPair;
}

export async function changePassword(payload: ChangePasswordPayload): Promise<ChangePasswordResponse> {
  const res = await httpClient.post<ApiEnvelope<ChangePasswordResponse>>('/auth/change-password', payload);
  return res.data?.data ?? { updated: true };
}
