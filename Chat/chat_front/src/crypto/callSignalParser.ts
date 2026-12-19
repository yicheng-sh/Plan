import type { CallMediaKind, CallSignalKind, CallSignalMessage } from '@/types/call';
import type { MessagePlaintext } from '@/types/message';

const VALID_SIGNALS = new Set<CallSignalKind>([
  'offer',
  'answer',
  'ice',
  'ringing',
  'decline',
  'busy',
  'hangup',
  'renegotiate'
]);

const VALID_MEDIA = new Set<CallMediaKind>(['audio', 'video']);

const CALL_SAFETY_EMOJI_POOL = [
  '🛡️', '🔐', '🌿', '🌊', '🔥', '⚡', '🌙', '☀️',
  '💎', '🧭', '🦊', '🦉', '🐬', '🦋', '🍀', '🌸',
  '🏔️', '⚓', '🎯', '🔔', '🎈', '🧩', '🪐', '🌈',
  '🎼', '🚀', '🧸', '🍉', '🥑', '🌵', '🐚', '🪁'
] as const;

/**
 * Wraps a call signaling payload inside a Signal-compatible MessagePlaintext carrier.
 * Strictly carried over `call.signal` WebSocket frames and NEVER stored in the chat `messages` table.
 */
export function packCallSignalEnvelope(signal: CallSignalMessage): MessagePlaintext {
  return {
    v: 1,
    type: 'call_signal',
    text: JSON.stringify(signal),
    reply_to: null,
    burn_ttl: 0,
    view_once: false
  };
}

/**
 * Strictly validates and extracts a CallSignalMessage from a decrypted Signal envelope.
 */
export function parseCallSignalEnvelope(plaintext: MessagePlaintext): CallSignalMessage {
  if (!plaintext || plaintext.v !== 1 || plaintext.type !== 'call_signal') {
    throw new Error('非法的加密通话信令封装类型');
  }
  let parsed: Partial<CallSignalMessage>;
  try {
    parsed = JSON.parse(plaintext.text) as Partial<CallSignalMessage>;
  } catch {
    throw new Error('加密通话信令 JSON 解析失败');
  }

  if (!parsed || parsed.v !== 1) {
    throw new Error('不支持的通话信令版本');
  }
  const callId = typeof parsed.call_id === 'string' ? parsed.call_id.trim() : '';
  if (!callId || callId.length > 128) {
    throw new Error('通话信令缺少有效的 call_id');
  }
  if (typeof parsed.signal !== 'string' || !VALID_SIGNALS.has(parsed.signal as CallSignalKind)) {
    throw new Error('未知的通话信令指令');
  }
  const media =
    typeof parsed.media === 'string' && VALID_MEDIA.has(parsed.media as CallMediaKind)
      ? (parsed.media as CallMediaKind)
      : undefined;

  const sdp = typeof parsed.sdp === 'string' ? parsed.sdp : undefined;
  const candidate =
    parsed.candidate && typeof parsed.candidate === 'object'
      ? (parsed.candidate as RTCIceCandidateInit)
      : undefined;
  const reason = typeof parsed.reason === 'string' ? parsed.reason.slice(0, 80) : undefined;
  const ts = typeof parsed.ts === 'number' && Number.isFinite(parsed.ts) ? parsed.ts : Date.now();

  return {
    v: 1,
    call_id: callId,
    signal: parsed.signal as CallSignalKind,
    media,
    sdp,
    candidate,
    reason,
    ts
  };
}

/**
 * Derives 4 deterministic high-contrast verification emojis from a 60-digit Safety Number
 * (or fallback session seed) so both peers can visually verify call identity at a glance.
 */
export function deriveCallSafetyEmojis(seed: string): string[] {
  const normalized = (seed || '').replace(/\s+/g, '');
  if (!normalized) {
    return ['🛡️', '🔐', '💎', '🧭'];
  }
  const result: string[] = [];
  for (let slot = 0; slot < 4; slot += 1) {
    let hash = 2166136261 ^ (slot * 16777619);
    for (let i = 0; i < normalized.length; i += 1) {
      hash ^= normalized.charCodeAt(i) + slot * 31;
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % CALL_SAFETY_EMOJI_POOL.length;
    result.push(CALL_SAFETY_EMOJI_POOL[idx]);
  }
  return result;
}

export function formatCallDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}
