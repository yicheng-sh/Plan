export const CONTACT_STATUS_NORMAL = 1 as const;
export const CONTACT_STATUS_BLOCKED = 2 as const;

export type ContactStatus = typeof CONTACT_STATUS_NORMAL | typeof CONTACT_STATUS_BLOCKED;

export interface PublicUserSummary {
  id: number;
  username: string;
  nickname: string;
  avatar_url: string;
  bio: string;
}

export interface ContactItem {
  peer_id: number;
  username: string;
  nickname: string;
  avatar_url: string;
  bio: string;
  status: ContactStatus;
  created_at: string;
}

export interface AddContactPayload {
  peer_id?: number;
  username?: string;
}

/**
 * IndexedDB `conversations` table schema (aligned with 02-ARCHITECTURE-AND-PROTOCOL.md)
 */
export interface LocalConversation {
  peerId: number;
  peerUsername: string;
  peerNickname: string;
  peerAvatar: string;
  lastMsgPreview: string;
  lastMsgAt: number;
  unreadCount: number;
  pinned: boolean;
  muted: boolean;
  burnTtlSeconds: number;
  draftText?: string;
  safetyVerifiedDigits?: string | null;
}
