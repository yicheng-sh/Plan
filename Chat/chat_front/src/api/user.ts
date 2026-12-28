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

export async function uploadMyAvatar(blob: Blob, filename: string): Promise<UserProfile> {
  const formData = new FormData();
  formData.append('file', blob, filename);
  const res = await httpClient.post<ApiEnvelope<UserProfile>>('/users/me/avatar', formData);
  return res.data.data;
}

export async function deleteMyAccount(password: string): Promise<void> {
  await httpClient.delete<ApiEnvelope<{ deleted: boolean }>>('/users/me', {
    data: { password }
  });
}
