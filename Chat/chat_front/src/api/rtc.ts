import { httpClient } from '@/api/http';
import type { ApiEnvelope } from '@/types/auth';
import type { ICEServersPayload } from '@/types/call';
import { logger } from '@/utils/logger';

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
];

export async function fetchICEServers(): Promise<RTCIceServer[]> {
  try {
    const res = await httpClient.get<ApiEnvelope<ICEServersPayload>>('/rtc/ice-servers');
    const list = res.data?.data?.ice_servers;
    if (Array.isArray(list) && list.length > 0) {
      return list;
    }
    return FALLBACK_ICE_SERVERS;
  } catch (err) {
    logger.warn('rtc', 'fetch_ice_servers', '获取服务端 ICE 配置失败，降级使用默认 STUN', undefined, err);
    return FALLBACK_ICE_SERVERS;
  }
}
