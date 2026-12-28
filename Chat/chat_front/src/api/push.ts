import { httpClient } from '@/api/http';
import type { ApiEnvelope } from '@/types/auth';

export interface VAPIDPublicKeyDTO {
  public_key: string;
  enabled: boolean;
}

export interface SubscribePushPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export async function fetchVapidPublicKey(): Promise<VAPIDPublicKeyDTO> {
  const res = await httpClient.get<ApiEnvelope<VAPIDPublicKeyDTO>>('/push/vapid-public-key');
  return res.data.data;
}

export async function subscribeWebPushApi(payload: SubscribePushPayload): Promise<void> {
  await httpClient.post<ApiEnvelope<{ subscribed: boolean }>>('/push/subscribe', payload);
}

export async function unsubscribeWebPushApi(endpoint: string): Promise<void> {
  await httpClient.delete<ApiEnvelope<{ unsubscribed: boolean }>>('/push/unsubscribe', {
    data: { endpoint }
  });
}
