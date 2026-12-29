import { getWsBaseUrl } from '@/config';
import { refreshAccessToken, tokenStorage } from '@/api/http';
import type {
  CallSignalResultWirePayload,
  CallSignalWirePayload
} from '@/types/call';
import type {
  ContactAcceptedEventPayload,
  ContactRequestEventPayload,
  MsgAckPayload,
  MsgDeliverPayload,
  MsgReadPayload,
  MsgRevokePayload,
  MsgSendPayload,
  PeerPresence,
  TypingPayload,
  WSConnectionState,
  WSFrame
} from '@/types/message';
import { logger } from '@/utils/logger';

export interface WSServerErrorPayload {
  code?: number;
  message?: string;
  client_msg_id?: string;
  req_id?: string;
}

export interface WSClientHandlers {
  onStateChange?: (state: WSConnectionState) => void;
  onDeliver?: (payload: MsgDeliverPayload) => void;
  onAck?: (payload: MsgAckPayload) => void;
  onRead?: (payload: MsgReadPayload) => void;
  onRevoke?: (payload: MsgRevokePayload) => void;
  onTyping?: (payload: TypingPayload) => void;
  onPresence?: (payload: PeerPresence) => void;
  onContactRequest?: (payload: ContactRequestEventPayload) => void;
  onContactAccepted?: (payload: ContactAcceptedEventPayload) => void;
  onCallSignal?: (payload: CallSignalWirePayload) => void;
  onCallSignalResult?: (payload: CallSignalResultWirePayload) => void;
  onSendTimeout?: (clientMsgId: string) => void;
  onServerError?: (payload: WSServerErrorPayload) => void;
}

const HEARTBEAT_INTERVAL_MS = 30000;
const SEND_TIMEOUT_MS = 10000;
const INITIAL_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 30000;

export function createClientMsgId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `m_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

export class ChatWSClient {
  private socket: WebSocket | null = null;
  private state: WSConnectionState = 'disconnected';
  private handlers: WSClientHandlers = {};
  private shouldReconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pendingSendTimers = new Map<string, ReturnType<typeof setTimeout>>();

  setHandlers(handlers: WSClientHandlers): void {
    this.handlers = handlers;
  }

  getState(): WSConnectionState {
    return this.state;
  }

  connect(): void {
    const token = tokenStorage.getAccessToken();
    if (!token) {
      logger.warn('ws', 'connect', '缺少访问令牌，取消建立 WebSocket 连接');
      return;
    }

    this.shouldReconnect = true;
    this.clearReconnectTimer();

    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const url = `${getWsBaseUrl()}?token=${encodeURIComponent(token)}`;
    this.updateState('connecting');

    try {
      const ws = new WebSocket(url);
      this.socket = ws;

      ws.onopen = () => {
        if (this.socket !== ws) return;
        this.reconnectAttempts = 0;
        this.updateState('connected');
        this.startHeartbeat();
        logger.info('ws', 'open', 'WebSocket 连接已建立');
      };

      ws.onmessage = (event: MessageEvent) => {
        if (typeof event.data !== 'string') return;
        this.handleRawFrame(event.data);
      };

      ws.onerror = (err) => {
        logger.warn('ws', 'error', 'WebSocket 连接发生错误', undefined, err);
      };

      ws.onclose = () => {
        if (this.socket === ws) {
          this.socket = null;
        }
        this.stopHeartbeat();
        this.updateState('disconnected');
        if (this.shouldReconnect) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      logger.error('ws', 'connect', '创建 WebSocket 实例失败', undefined, err);
      this.updateState('disconnected');
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.clearAllSendTimers();

    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.onopen = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'user logout');
      }
    }
    this.updateState('disconnected');
  }

  sendMessage(payload: MsgSendPayload): boolean {
    const sent = this.sendFrame('msg.send', payload, payload.client_msg_id);
    if (!sent) {
      return false;
    }

    this.clearSendTimer(payload.client_msg_id);
    const timer = setTimeout(() => {
      this.pendingSendTimers.delete(payload.client_msg_id);
      logger.warn('ws', 'send_timeout', '消息发送超时未收到服务端回执', {
        client_msg_id: payload.client_msg_id
      });
      this.handlers.onSendTimeout?.(payload.client_msg_id);
    }, SEND_TIMEOUT_MS);
    this.pendingSendTimers.set(payload.client_msg_id, timer);
    return true;
  }

  sendAck(payload: MsgAckPayload): boolean {
    return this.sendFrame('msg.ack', payload);
  }

  sendRead(payload: MsgReadPayload): boolean {
    return this.sendFrame('msg.read', payload);
  }

  sendRevoke(payload: MsgRevokePayload): boolean {
    return this.sendFrame('msg.revoke', payload);
  }

  sendTyping(payload: TypingPayload): boolean {
    return this.sendFrame('typing', payload);
  }

  queryPresence(peerId: number): boolean {
    return this.sendFrame('presence.query', { peer_id: peerId });
  }

  sendCallSignal(payload: CallSignalWirePayload): boolean {
    return this.sendFrame('call.signal', payload);
  }

  cancelPendingSend(clientMsgId: string): void {
    this.clearSendTimer(clientMsgId);
  }

  /**
   * Re-establishes the active WebSocket connection immediately using the latest access token
   * (e.g. right after password change rotates token_version on the current device).
   */
  reconnectWithFreshToken(): void {
    const wasManaged = this.shouldReconnect || this.socket !== null;
    if (!wasManaged) return;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.onopen = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'token rotated');
      }
    }
    this.updateState('disconnected');
    this.reconnectAttempts = 0;
    this.connect();
  }

  private sendFrame(type: string, payload: unknown, reqId?: string): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    const frame: WSFrame = {
      type,
      req_id: reqId || createClientMsgId(),
      payload
    };
    try {
      this.socket.send(JSON.stringify(frame));
      return true;
    } catch (err) {
      logger.warn('ws', 'send_frame', '发送 WebSocket 帧失败', { type }, err);
      return false;
    }
  }

  private handleRawFrame(raw: string): void {
    let frame: WSFrame;
    try {
      frame = JSON.parse(raw) as WSFrame;
    } catch (err) {
      logger.warn('ws', 'parse_frame', '解析 WebSocket JSON 帧失败', undefined, err);
      return;
    }

    switch (frame.type) {
      case 'pong':
        break;
      case 'msg.deliver':
        if (frame.payload) {
          this.handlers.onDeliver?.(frame.payload as MsgDeliverPayload);
        }
        break;
      case 'msg.ack':
        if (frame.payload) {
          const ack = frame.payload as MsgAckPayload;
          if (ack.client_msg_id) {
            this.clearSendTimer(ack.client_msg_id);
          }
          this.handlers.onAck?.(ack);
        }
        break;
      case 'msg.read':
        if (frame.payload) {
          this.handlers.onRead?.(frame.payload as MsgReadPayload);
        }
        break;
      case 'msg.revoke':
        if (frame.payload) {
          this.handlers.onRevoke?.(frame.payload as MsgRevokePayload);
        }
        break;
      case 'typing':
        if (frame.payload) {
          this.handlers.onTyping?.(frame.payload as TypingPayload);
        }
        break;
      case 'presence':
        if (frame.payload) {
          this.handlers.onPresence?.(frame.payload as PeerPresence);
        }
        break;
      case 'contact_request':
        if (frame.payload) {
          this.handlers.onContactRequest?.(frame.payload as ContactRequestEventPayload);
        }
        break;
      case 'contact_accepted':
        if (frame.payload) {
          this.handlers.onContactAccepted?.(frame.payload as ContactAcceptedEventPayload);
        }
        break;
      case 'call.signal':
        if (frame.payload) {
          this.handlers.onCallSignal?.(frame.payload as CallSignalWirePayload);
        }
        break;
      case 'call.signal.result':
        if (frame.payload) {
          this.handlers.onCallSignalResult?.(frame.payload as CallSignalResultWirePayload);
        }
        break;
      case 'error': {
        const rawErr =
          frame.payload && typeof frame.payload === 'object'
            ? (frame.payload as Record<string, unknown>)
            : {};
        const clientMsgId =
          typeof rawErr.client_msg_id === 'string' && rawErr.client_msg_id.trim()
            ? rawErr.client_msg_id.trim()
            : undefined;
        const reqId =
          typeof frame.req_id === 'string' && frame.req_id.trim()
            ? frame.req_id.trim()
            : undefined;
        const message =
          typeof rawErr.message === 'string'
            ? rawErr.message
            : typeof rawErr.msg === 'string'
              ? rawErr.msg
              : undefined;
        const code = typeof rawErr.code === 'number' ? rawErr.code : undefined;

        const timerKey = clientMsgId || reqId;
        if (timerKey) {
          this.clearSendTimer(timerKey);
        }

        logger.warn('ws', 'server_error', '服务端返回 WebSocket 错误帧', {
          code,
          client_msg_id: clientMsgId,
          req_id: reqId,
          message
        });
        this.handlers.onServerError?.({
          code,
          message,
          client_msg_id: clientMsgId,
          req_id: reqId
        });
        break;
      }
      default:
        break;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.sendFrame('ping', { ts: Math.floor(Date.now() / 1000) });
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const baseDelay = Math.min(
      INITIAL_RECONNECT_MS * Math.pow(2, this.reconnectAttempts),
      MAX_RECONNECT_MS
    );
    const jitter = Math.floor(Math.random() * 400);
    const delay = baseDelay + jitter;
    this.reconnectAttempts += 1;

    logger.info('ws', 'reconnect', 'WebSocket 已断开，准备指数退避重连', {
      attempt: this.reconnectAttempts,
      delay_ms: delay
    });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldReconnect) return;
      void (async () => {
        // Attempt silent JWT refresh before reconnecting in case access token expired
        if (this.reconnectAttempts % 2 === 1 && tokenStorage.getRefreshToken()) {
          await refreshAccessToken();
        }
        if (this.shouldReconnect) {
          this.connect();
        }
      })();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearSendTimer(clientMsgId: string): void {
    const timer = this.pendingSendTimers.get(clientMsgId);
    if (timer) {
      clearTimeout(timer);
      this.pendingSendTimers.delete(clientMsgId);
    }
  }

  private clearAllSendTimers(): void {
    for (const timer of this.pendingSendTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingSendTimers.clear();
  }

  private updateState(next: WSConnectionState): void {
    if (this.state !== next) {
      this.state = next;
      this.handlers.onStateChange?.(next);
    }
  }
}

export const chatWSClient = new ChatWSClient();
