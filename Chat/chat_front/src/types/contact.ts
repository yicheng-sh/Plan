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

export const FRIEND_REQUEST_STATUS_PENDING = 0 as const;
export const FRIEND_REQUEST_STATUS_ACCEPTED = 1 as const;
export const FRIEND_REQUEST_STATUS_REJECTED = 2 as const;

export type FriendRequestStatus =
  | typeof FRIEND_REQUEST_STATUS_PENDING
  | typeof FRIEND_REQUEST_STATUS_ACCEPTED
  | typeof FRIEND_REQUEST_STATUS_REJECTED;

export interface FriendRequestItem {
  id: number;
  from_user_id: number;
  to_user_id: number;
  peer_id: number;
  username: string;
  nickname: string;
  avatar_url: string;
  bio: string;
  message: string;
  status: FriendRequestStatus;
  created_at: string;
  updated_at: string;
}

export interface FriendRequestListResponse {
  incoming: FriendRequestItem[];
  outgoing: FriendRequestItem[];
}

export interface CreateFriendRequestPayload {
  to_user_id?: number;
  username?: string;
  message?: string;
}

export interface CreateFriendRequestResponse {
  request: FriendRequestItem;
  auto_accepted: boolean;
  contact?: ContactItem;
}

export interface RespondFriendRequestResponse {
  request: FriendRequestItem;
  contact?: ContactItem;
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
  pinnedMessageId?: string | null;
  pinnedPreview?: string;
  remark?: string;
  manualUnread?: boolean;
}
