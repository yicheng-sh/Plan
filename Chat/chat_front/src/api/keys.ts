import { httpClient } from '@/api/http';
import type { ApiEnvelope } from '@/types/auth';
import type {
  PreKeyBundleResponse,
  PreKeyCountResponse,
  UploadKeyBundlePayload
} from '@/types/crypto';

export async function uploadKeyBundle(payload: UploadKeyBundlePayload): Promise<PreKeyCountResponse> {
  const res = await httpClient.put<ApiEnvelope<PreKeyCountResponse>>('/keys/bundle', payload);
  return res.data.data;
}

export async function fetchPeerKeyBundle(
  userId: number,
  options?: { readonly?: boolean }
): Promise<PreKeyBundleResponse> {
  const res = await httpClient.get<ApiEnvelope<PreKeyBundleResponse>>(
    `/keys/bundle/${userId}`,
    options?.readonly ? { params: { readonly: 1 } } : undefined
  );
  return res.data.data;
}

export async function fetchPreKeyCount(): Promise<PreKeyCountResponse> {
  const res = await httpClient.get<ApiEnvelope<PreKeyCountResponse>>('/keys/prekey-count');
  return res.data.data;
}
