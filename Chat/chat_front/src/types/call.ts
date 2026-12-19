export type CallMediaKind = 'audio' | 'video';

export type CallSignalKind =
  | 'offer'
  | 'answer'
  | 'ice'
  | 'ringing'
  | 'decline'
  | 'busy'
  | 'hangup'
  | 'renegotiate';

export type CallState =
  | 'idle'
  | 'outgoing'
  | 'incoming'
  | 'connecting'
  | 'connected'
  | 'ended';

export type CallEndReason =
  | 'hangup'
  | 'remote_hangup'
  | 'declined'
  | 'busy'
  | 'timeout'
  | 'peer_offline'
  | 'forbidden'
  | 'failed'
  | 'disconnected'
  | 'cancelled';

export type CallNetworkQuality = 'connecting' | 'good' | 'reconnecting';

/**
 * Decrypted Signal-protected call signaling payload carried inside `call.signal` ciphertext.
 */
export interface CallSignalMessage {
  v: 1;
  call_id: string;
  signal: CallSignalKind;
  media?: CallMediaKind;
  sdp?: string;
  candidate?: RTCIceCandidateInit;
  reason?: string;
  ts: number;
}

/**
 * Wire payload exchanged over WebSocket event `call.signal`.
 */
export interface CallSignalWirePayload {
  call_id: string;
  to_user_id?: number;
  from_user_id?: number;
  envelope_type: number;
  ciphertext: string;
  sent_at?: number;
}

/**
 * Wire payload returned by server on WebSocket event `call.signal.result`.
 */
export interface CallSignalResultWirePayload {
  call_id: string;
  to_user_id: number;
  status: 'delivered' | 'peer_offline' | 'blocked' | 'forbidden';
}

export interface ICEServersPayload {
  ice_servers: RTCIceServer[];
  ttl_seconds: number;
}

export interface CallPeerInfo {
  peerId: number;
  peerName: string;
  peerAvatar: string;
}

export interface CallSessionSnapshot {
  callId: string;
  peerId: number | null;
  peerName: string;
  peerAvatar: string;
  mediaKind: CallMediaKind;
  direction: 'out' | 'in';
  state: CallState;
  endReason: CallEndReason | null;
  muted: boolean;
  cameraEnabled: boolean;
  facingMode: 'user' | 'environment';
  minimized: boolean;
  connectedAt: number | null;
  durationSec: number;
  networkQuality: CallNetworkQuality;
  safetyEmojis: string[];
  remoteVideoActive: boolean;
}
