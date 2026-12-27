import { getServerUrl } from '@/config';
import { hashServerUrlScope } from '@/db/index';

export const MAX_REMARK_LENGTH = 32;

function remarkStorageKey(userId: number, serverUrlOverride?: string): string {
  const scope = hashServerUrlScope(serverUrlOverride ?? getServerUrl());
  return `chat_contact_remarks_v1_u${userId}_${scope}`;
}

export function normalizeRemark(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_REMARK_LENGTH);
}

export function loadAllContactRemarks(
  userId?: number | null,
  serverUrlOverride?: string
): Record<number, string> {
  if (!userId || typeof localStorage === 'undefined') return {};
  const raw = localStorage.getItem(remarkStorageKey(userId, serverUrlOverride));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const peerId = Number(k);
      const clean = normalizeRemark(typeof v === 'string' ? v : '');
      if (Number.isInteger(peerId) && peerId > 0 && clean) {
        out[peerId] = clean;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getContactRemark(
  userId?: number | null,
  peerId?: number | null,
  serverUrlOverride?: string
): string {
  if (!userId || !peerId) return '';
  const map = loadAllContactRemarks(userId, serverUrlOverride);
  return map[peerId] ?? '';
}

export function setContactRemark(
  userId: number,
  peerId: number,
  remark: string,
  serverUrlOverride?: string
): string {
  const normalized = normalizeRemark(remark);
  if (!userId || !peerId || typeof localStorage === 'undefined') {
    return normalized;
  }
  const current = loadAllContactRemarks(userId, serverUrlOverride);
  if (normalized) {
    current[peerId] = normalized;
  } else {
    delete current[peerId];
  }
  const key = remarkStorageKey(userId, serverUrlOverride);
  if (Object.keys(current).length === 0) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, JSON.stringify(current));
  }
  return normalized;
}

export function clearAllContactRemarks(userId?: number | null, serverUrlOverride?: string): void {
  if (!userId || typeof localStorage === 'undefined') return;
  localStorage.removeItem(remarkStorageKey(userId, serverUrlOverride));
}

export function resolvePeerDisplayName(params: {
  remark?: string | null;
  nickname?: string | null;
  username?: string | null;
  fallbackId?: number;
}): string {
  const remark = normalizeRemark(params.remark);
  if (remark) return remark;
  const nick = (params.nickname ?? '').trim();
  if (nick) return nick;
  const uname = (params.username ?? '').trim();
  if (uname) return uname;
  return params.fallbackId ? `#${params.fallbackId}` : '?';
}
