import { httpClient } from '@/api/http';
import type { ApiEnvelope, UpdateProfilePayload, UserProfile } from '@/types/auth';

export async function fetchMyProfile(): Promise<UserProfile> {
  const res = await httpClient.get<ApiEnvelope<UserProfile>>('/users/me');
  return res.data.data;
}

export async function updateMyProfile(payload: UpdateProfilePayload): Promise<UserProfile> {
  const res = await httpClient.patch<ApiEnvelope<UserProfile>>('/users/me', payload);
  return res.data.data;
}
