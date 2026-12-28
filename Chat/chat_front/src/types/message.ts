export type MessageContentType =
  | 'text'
  | 'image'
  | 'video'
  | 'file'
  | 'audio'
  | 'system'
  | 'burn_timer_update'
  | 'edit'
  | 'reaction'
  | 'pin_update'
  | 'call_signal';

export const PRESET_REACTION_EMOJIS = ['👍', '❤️', '😂', '🔥', '👀', '🙏'] as const;

export interface MessageReactionPayload {
  target_msg_id: string;
  emoji: string;
  action: 'add' | 'remove';
}

export interface MessageCryptoProof {
  envelopeType: 1 | 2; // 1 = X3DH + Double Ratchet, 2 = Double Ratchet
  ciphertextPreview: string;
  ciphertextBytes: number;
  mediaCipher?: 'AES-256-GCM';
  mediaSha256?: string;
}

export type MessageDirection = 'in' | 'out';

export type MessageStatus =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'revoked';

export interface PendingEncryptedEnvelope {
  envelopeType: 1 | 2;
  ciphertext: string;
}

export interface MediaAttachmentMeta {
  object_key: string;
  file_key_b64: string;
  iv_b64: string;
  sha256: string;
  mime: string;
  name: string;
  size: number;
  duration_sec?: number;
  thumb_b64?: string;
  width?: number;
  height?: number;
}

/**
 * Plaintext message schema before encryption (aligned with 02-ARCHITECTURE-AND-PROTOCOL.md §5.1)
 */
export interface MessagePlaintext {
  v: 1;
  type: MessageContentType;
  text: string;
  reply_to: string | null;
  burn_ttl: number;
  view_once: boolean;
  media?: MediaAttachmentMeta;
  edit_target_id?: string;
  reaction?: MessageReactionPayload;
  pin_target_id?: string | null;
}

/**
 * IndexedDB `messages` table schema (aligned with 02-ARCHITECTURE-AND-PROTOCOL.md §3)
 */
export interface LocalMessage {
  id: string; // clientMsgId (PK)
  serverMsgId: string;
  peerId: number;
  senderId: number;
  direction: MessageDirection;
  contentType: MessageContentType;
  plaintextPayload: MessagePlaintext;
  status: MessageStatus;
  replyToId: string | null;
  burnTtlSeconds: number;
  burnAt: number | null;
  isViewOnce: boolean;
  viewOnceConsumed: boolean;
  editedAt?: number | null;
  reactions?: Record<string, number[]>;
  cryptoProof?: MessageCryptoProof;
  pendingEnvelope?: PendingEncryptedEnvelope | null;
  createdAt: number;
}

export type WSConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface WSFrame<T = unknown> {
  type: string;
  req_id?: string;
  payload?: T;
}

export interface MsgSendPayload {
  client_msg_id: string;
  to_user_id: number;
  envelope_type: number;
  ciphertext: string;
}

export interface MsgDeliverPayload {
  server_msg_id: string;
  client_msg_id: string;
  from_user_id: number;
  envelope_type: number;
  ciphertext: string;
  created_at: number;
}

export interface MsgAckPayload {
  server_msg_id?: string;
  client_msg_id?: string;
  ack_type: 'server_received' | 'client_delivered';
  peer_id?: number;
}

export interface MsgReadPayload {
  peer_id: number;
  up_to_msg_id: string;
  read_at: number;
  force_burn_sync?: boolean;
  burn_only?: boolean;
  server_msg_id?: string;
}

export interface MsgRevokePayload {
  peer_id: number;
  target_client_msg_id: string;
  server_msg_id?: string;
}

export interface TypingPayload {
  peer_id: number;
  is_typing: boolean;
}

export interface PeerPresence {
  user_id: number;
  online: boolean;
  last_seen: number;
  hidden?: boolean;
}

export interface ContactRequestEventPayload {
  request_id: number;
  from_user_id: number;
  username: string;
  nickname: string;
  avatar_url: string;
  message: string;
  created_at: number;
}

export interface ContactAcceptedEventPayload {
  request_id: number;
  peer_id: number;
  username: string;
  nickname: string;
  avatar_url: string;
  accepted_at: number;
}
