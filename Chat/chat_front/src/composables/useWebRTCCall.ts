import { reactive, shallowRef } from 'vue';
import { fetchICEServers } from '@/api/rtc';
import { getActiveSignalProvider, getCryptoProvider, type CryptoProvider } from '@/crypto/index';
import {
  deriveCallSafetyEmojis,
  formatCallDuration,
  packCallSignalEnvelope,
  parseCallSignalEnvelope
} from '@/crypto/callSignalParser';
import { i18n } from '@/i18n/index';
import {
  startIncomingRingtone,
  startOutgoingRingback,
  stopAllCallTones
} from '@/utils/callRingtone';
import { logger } from '@/utils/logger';
import { chatWSClient, createClientMsgId } from '@/ws/wsClient';
import type {
  CallEndReason,
  CallMediaKind,
  CallPeerInfo,
  CallSessionSnapshot,
  CallSignalMessage,
  CallSignalResultWirePayload,
  CallSignalWirePayload
} from '@/types/call';

export const CALL_RING_TIMEOUT_MS = 45_000;
const ENDED_DISMISS_DELAY_MS = 1800;

export interface WebRTCCallEngineDeps {
  getCurrentUserId: () => number | null;
  resolvePeerInfo: (peerId: number) => CallPeerInfo;
  isPeerMuted: (peerId: number) => boolean;
  isConnected?: () => boolean;
  getCrypto: () => CryptoProvider;
  getSafetySeed: (peerId: number, callId: string) => Promise<string>;
  fetchIceServers: () => Promise<RTCIceServer[]>;
  sendWireSignal: (payload: CallSignalWirePayload) => boolean;
  recordLocalCallSummary: (peerId: number, text: string) => Promise<void>;
  formatSummary: (params: {
    mediaKind: CallMediaKind;
    direction: 'out' | 'in';
    endReason: CallEndReason;
    durationSec: number;
  }) => string;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  ringtone?: {
    startIncoming: (muted?: boolean) => void;
    startOutgoing: (muted?: boolean) => void;
    stopAll: () => void;
  };
  onNotify?: (kind: 'info' | 'warning' | 'error', text: string) => void;
  ringTimeoutMs?: number;
}

function createInitialSnapshot(): CallSessionSnapshot {
  return {
    callId: '',
    peerId: null,
    peerName: '',
    peerAvatar: '',
    mediaKind: 'audio',
    direction: 'out',
    state: 'idle',
    endReason: null,
    muted: false,
    cameraEnabled: false,
    facingMode: 'user',
    minimized: false,
    connectedAt: null,
    durationSec: 0,
    networkQuality: 'connecting',
    safetyEmojis: [],
    remoteVideoActive: false
  };
}

export function createWebRTCCallEngine(initialDeps: WebRTCCallEngineDeps) {
  const mutableDeps: WebRTCCallEngineDeps = { ...initialDeps };
  const session = reactive<CallSessionSnapshot>(createInitialSnapshot());
  const localStream = shallowRef<MediaStream | null>(null);
  const remoteStream = shallowRef<MediaStream | null>(null);

  let pc: RTCPeerConnection | null = null;
  let remoteDescriptionSet = false;
  let pendingIceCandidates: RTCIceCandidateInit[] = [];
  let pendingOfferSdp: string | null = null;
  let ringTimer: ReturnType<typeof setTimeout> | null = null;
  let durationTimer: ReturnType<typeof setInterval> | null = null;
  let endedResetTimer: ReturnType<typeof setTimeout> | null = null;

  const defaultRingtone = {
    startIncoming: startIncomingRingtone,
    startOutgoing: startOutgoingRingback,
    stopAll: stopAllCallTones
  };

  function getRingtone() {
    return mutableDeps.ringtone ?? defaultRingtone;
  }

  function getRingTimeoutMs(): number {
    return mutableDeps.ringTimeoutMs ?? CALL_RING_TIMEOUT_MS;
  }

  /**
   * Hot-update engine dependency callbacks in place without replacing the singleton reference.
   */
  function configure(nextDeps: Partial<WebRTCCallEngineDeps>): void {
    Object.assign(mutableDeps, nextDeps);
  }

  function clearRingTimer(): void {
    if (ringTimer) {
      clearTimeout(ringTimer);
      ringTimer = null;
    }
  }

  function clearDurationTimer(): void {
    if (durationTimer) {
      clearInterval(durationTimer);
      durationTimer = null;
    }
  }

  function clearEndedResetTimer(): void {
    if (endedResetTimer) {
      clearTimeout(endedResetTimer);
      endedResetTimer = null;
    }
  }

  function stopMediaStream(stream: MediaStream | null): void {
    if (!stream || typeof stream.getTracks !== 'function') return;
    const tracks = stream.getTracks();
    if (!tracks) return;
    for (const track of tracks) {
      try {
        track.stop();
      } catch {
        // Ignore individual track stop failures
      }
    }
  }

  function cleanupCallResources(): void {
    clearRingTimer();
    clearDurationTimer();
    getRingtone().stopAll();

    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
      pc = null;
    }

    stopMediaStream(localStream.value);
    stopMediaStream(remoteStream.value);
    localStream.value = null;
    remoteStream.value = null;
    remoteDescriptionSet = false;
    pendingIceCandidates = [];
    pendingOfferSdp = null;
  }

  function resetToIdle(): void {
    clearEndedResetTimer();
    Object.assign(session, createInitialSnapshot());
  }

  async function sendEncryptedSignal(peerId: number, signalMsg: CallSignalMessage): Promise<boolean> {
    try {
      const carrier = packCallSignalEnvelope(signalMsg);
      const encrypted = await mutableDeps.getCrypto().encrypt(peerId, carrier);
      return mutableDeps.sendWireSignal({
        call_id: signalMsg.call_id,
        to_user_id: peerId,
        envelope_type: encrypted.envelopeType,
        ciphertext: encrypted.ciphertext,
        sent_at: signalMsg.ts
      });
    } catch (err) {
      logger.warn(
        'rtc',
        'send_signal',
        '加密发送 WebRTC 通话信令失败',
        { peer_id: peerId, call_id: signalMsg.call_id, signal: signalMsg.signal },
        err
      );
      return false;
    }
  }

  async function refreshSafetyEmojis(peerId: number, callId: string): Promise<void> {
    try {
      const seed = await mutableDeps.getSafetySeed(peerId, callId);
      if (session.callId === callId && session.peerId === peerId) {
        session.safetyEmojis = deriveCallSafetyEmojis(seed);
      }
    } catch {
      if (session.callId === callId && session.peerId === peerId) {
        session.safetyEmojis = deriveCallSafetyEmojis(`${peerId}:${callId}`);
      }
    }
  }

  async function acquireMedia(
    mediaKind: CallMediaKind,
    facingMode: 'user' | 'environment' = 'user'
  ): Promise<MediaStream> {
    const constraints: MediaStreamConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video:
        mediaKind === 'video'
          ? {
              facingMode,
              width: { ideal: 1280 },
              height: { ideal: 720 }
            }
          : false
    };

    if (mutableDeps.getUserMedia) {
      return mutableDeps.getUserMedia(constraints);
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器或环境不支持音视频采集（需 HTTPS 安全上下文）');
    }
    return navigator.mediaDevices.getUserMedia(constraints);
  }

  async function createAndBindPeerConnection(
    callId: string,
    peerId: number,
    stream: MediaStream
  ): Promise<RTCPeerConnection> {
    const iceServers = await mutableDeps.fetchIceServers();
    const rtcConfig: RTCConfiguration = { iceServers };
    const peerConn = mutableDeps.createPeerConnection
      ? mutableDeps.createPeerConnection(rtcConfig)
      : new RTCPeerConnection(rtcConfig);

    pc = peerConn;
    remoteDescriptionSet = false;

    for (const track of stream.getTracks()) {
      peerConn.addTrack(track, stream);
    }

    peerConn.onicecandidate = (event) => {
      if (!event.candidate || session.callId !== callId || session.peerId !== peerId) {
        return;
      }
      const candInit: RTCIceCandidateInit =
        typeof event.candidate.toJSON === 'function'
          ? event.candidate.toJSON()
          : {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex
            };
      void sendEncryptedSignal(peerId, {
        v: 1,
        call_id: callId,
        signal: 'ice',
        candidate: candInit,
        ts: Date.now()
      });
    };

    peerConn.ontrack = (event) => {
      if (session.callId !== callId) return;
      const incomingStream =
        event.streams && event.streams[0]
          ? event.streams[0]
          : (() => {
              const ms = remoteStream.value ?? new MediaStream();
              ms.addTrack(event.track);
              return ms;
            })();
      remoteStream.value = incomingStream;
      if (event.track.kind === 'video') {
        session.remoteVideoActive = true;
        event.track.onmute = () => {
          if (session.callId === callId) session.remoteVideoActive = false;
        };
        event.track.onunmute = () => {
          if (session.callId === callId) session.remoteVideoActive = true;
        };
      }
    };

    const handleStateUpdate = () => {
      if (pc !== peerConn || session.callId !== callId) return;
      const iceState = peerConn.iceConnectionState;
      const connState = peerConn.connectionState;

      if (iceState === 'connected' || iceState === 'completed' || connState === 'connected') {
        markConnected(callId, peerId);
      } else if (iceState === 'disconnected' || connState === 'disconnected') {
        if (session.state === 'connected') {
          session.networkQuality = 'reconnecting';
        }
      } else if (iceState === 'failed' || connState === 'failed') {
        void finishCall('failed', false);
      }
    };

    peerConn.oniceconnectionstatechange = handleStateUpdate;
    peerConn.onconnectionstatechange = handleStateUpdate;

    return peerConn;
  }

  function markConnected(callId: string, peerId: number): void {
    if (session.callId !== callId || session.state === 'connected' || session.state === 'idle') {
      return;
    }
    clearRingTimer();
    getRingtone().stopAll();
    session.state = 'connected';
    session.networkQuality = 'good';
    session.connectedAt = Date.now();
    session.durationSec = 0;

    clearDurationTimer();
    durationTimer = setInterval(() => {
      if (session.connectedAt && session.state === 'connected') {
        session.durationSec = Math.floor((Date.now() - session.connectedAt) / 1000);
      }
    }, 1000);

    void refreshSafetyEmojis(peerId, callId);
    logger.info('rtc', 'connected', '1v1 加密通话已接通（DTLS-SRTP）', {
      peer_id: peerId,
      call_id: callId,
      media: session.mediaKind
    });
  }

  async function flushPendingIceCandidates(): Promise<void> {
    if (!pc || !remoteDescriptionSet || pendingIceCandidates.length === 0) {
      return;
    }
    const queued = [...pendingIceCandidates];
    pendingIceCandidates = [];
    for (const candidate of queued) {
      if (!pc) break;
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        logger.warn('rtc', 'add_ice', '添加缓冲 ICE 候选失败', { call_id: session.callId }, err);
      }
    }
  }

  function armRingTimeout(callId: string): void {
    clearRingTimer();
    ringTimer = setTimeout(() => {
      if (
        session.callId === callId &&
        (session.state === 'outgoing' || session.state === 'incoming')
      ) {
        const shouldNotifyPeer = session.state === 'outgoing';
        void finishCall('timeout', shouldNotifyPeer);
      }
    }, getRingTimeoutMs());
  }

  async function finishCall(
    endReason: CallEndReason,
    notifyRemote: boolean,
    scheduleAutoReset = true
  ): Promise<void> {
    if (session.state === 'idle' || session.state === 'ended') {
      cleanupCallResources();
      return;
    }

    const callId = session.callId;
    const peerId = session.peerId;
    const mediaKind = session.mediaKind;
    const direction = session.direction;
    const durationSec =
      session.connectedAt !== null
        ? Math.max(session.durationSec, Math.floor((Date.now() - session.connectedAt) / 1000))
        : 0;

    if (notifyRemote && peerId !== null && callId) {
      const sig = endReason === 'declined' ? 'decline' : 'hangup';
      void sendEncryptedSignal(peerId, {
        v: 1,
        call_id: callId,
        signal: sig,
        reason: endReason,
        ts: Date.now()
      });
    }

    cleanupCallResources();
    session.state = 'ended';
    session.endReason = endReason;
    session.durationSec = durationSec;
    session.minimized = false;

    if (peerId !== null) {
      const summary = mutableDeps.formatSummary({
        mediaKind,
        direction,
        endReason,
        durationSec
      });
      if (summary) {
        try {
          await mutableDeps.recordLocalCallSummary(peerId, summary);
        } catch (err) {
          logger.warn('rtc', 'record_summary', '写入本地通话摘要记录失败', { peer_id: peerId }, err);
        }
      }
    }

    logger.info('rtc', 'ended', '加密通话已结束并释放媒体资源', {
      peer_id: peerId,
      call_id: callId,
      reason: endReason,
      duration_sec: durationSec
    });

    clearEndedResetTimer();
    if (scheduleAutoReset) {
      endedResetTimer = setTimeout(() => {
        resetToIdle();
      }, ENDED_DISMISS_DELAY_MS);
    }
  }

  async function startCall(peer: CallPeerInfo, mediaKind: CallMediaKind): Promise<boolean> {
    const meId = mutableDeps.getCurrentUserId();
    if (!meId) {
      mutableDeps.onNotify?.('warning', trCall('call.notReadyTip'));
      return false;
    }
    if (peer.peerId === meId) return false;
    if (session.state !== 'idle') {
      mutableDeps.onNotify?.('warning', trCall('call.busyTip'));
      return false;
    }
    if (mutableDeps.isConnected && !mutableDeps.isConnected()) {
      mutableDeps.onNotify?.('warning', trCall('call.wsDisconnectedTip'));
      return false;
    }

    clearEndedResetTimer();
    const callId = createClientMsgId();
    Object.assign(session, {
      ...createInitialSnapshot(),
      callId,
      peerId: peer.peerId,
      peerName: peer.peerName,
      peerAvatar: peer.peerAvatar,
      mediaKind,
      direction: 'out',
      state: 'outgoing',
      cameraEnabled: mediaKind === 'video',
      networkQuality: 'connecting'
    });

    try {
      const stream = await acquireMedia(mediaKind, 'user');
      if (session.callId !== callId) {
        stopMediaStream(stream);
        return false;
      }
      localStream.value = stream;
      const peerConn = await createAndBindPeerConnection(callId, peer.peerId, stream);
      const offer = await peerConn.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: mediaKind === 'video'
      });
      await peerConn.setLocalDescription(offer);

      const sent = await sendEncryptedSignal(peer.peerId, {
        v: 1,
        call_id: callId,
        signal: 'offer',
        media: mediaKind,
        sdp: offer.sdp ?? '',
        ts: Date.now()
      });
      if (!sent) {
        mutableDeps.onNotify?.('error', trCall('call.signalSendFailed'));
        await finishCall('failed', false);
        return false;
      }

      armRingTimeout(callId);
      getRingtone().startOutgoing(mutableDeps.isPeerMuted(peer.peerId));
      void refreshSafetyEmojis(peer.peerId, callId);
      return true;
    } catch (err) {
      logger.warn('rtc', 'start_call', '发起加密通话失败', { peer_id: peer.peerId, media: mediaKind }, err);
      cleanupCallResources();
      resetToIdle();
      const msg = err instanceof Error ? err.message : '';
      mutableDeps.onNotify?.('error', msg || trCall('call.startFailedTip'));
      return false;
    }
  }

  async function acceptIncomingCall(): Promise<boolean> {
    if (session.state !== 'incoming' || !session.peerId || !pendingOfferSdp) {
      return false;
    }
    const callId = session.callId;
    const peerId = session.peerId;
    const mediaKind = session.mediaKind;
    const offerSdp = pendingOfferSdp;

    clearRingTimer();
    getRingtone().stopAll();
    session.state = 'connecting';
    session.networkQuality = 'connecting';

    try {
      const stream = await acquireMedia(mediaKind, 'user');
      if (session.callId !== callId) {
        stopMediaStream(stream);
        return false;
      }
      localStream.value = stream;
      session.cameraEnabled = mediaKind === 'video';

      const peerConn = await createAndBindPeerConnection(callId, peerId, stream);
      await peerConn.setRemoteDescription({ type: 'offer', sdp: offerSdp });
      remoteDescriptionSet = true;
      await flushPendingIceCandidates();

      const answer = await peerConn.createAnswer();
      await peerConn.setLocalDescription(answer);

      const sent = await sendEncryptedSignal(peerId, {
        v: 1,
        call_id: callId,
        signal: 'answer',
        media: mediaKind,
        sdp: answer.sdp ?? '',
        ts: Date.now()
      });
      if (!sent) {
        await finishCall('failed', false);
        return false;
      }

      void refreshSafetyEmojis(peerId, callId);
      return true;
    } catch (err) {
      logger.warn('rtc', 'accept_call', '接听加密通话失败', { peer_id: peerId, call_id: callId }, err);
      await finishCall('failed', true);
      return false;
    }
  }

  async function declineIncomingCall(): Promise<void> {
    if (session.state !== 'incoming') return;
    await finishCall('declined', true);
  }

  async function hangupCall(): Promise<void> {
    if (session.state === 'idle' || session.state === 'ended') return;
    const reason: CallEndReason = session.state === 'outgoing' ? 'cancelled' : 'hangup';
    await finishCall(reason, true);
  }

  function toggleMute(): boolean {
    session.muted = !session.muted;
    if (localStream.value) {
      for (const track of localStream.value.getAudioTracks()) {
        track.enabled = !session.muted;
      }
    }
    return session.muted;
  }

  function toggleCamera(): boolean {
    session.cameraEnabled = !session.cameraEnabled;
    if (localStream.value) {
      for (const track of localStream.value.getVideoTracks()) {
        track.enabled = session.cameraEnabled;
      }
    }
    return session.cameraEnabled;
  }

  async function switchCamera(): Promise<void> {
    if (session.mediaKind !== 'video' || !pc || !localStream.value) return;
    const nextFacing: 'user' | 'environment' =
      session.facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextVideoStream = await acquireMedia('video', nextFacing);
      const nextTrack = nextVideoStream.getVideoTracks()[0];
      // Stop unused audio tracks from the helper stream
      for (const audioTrack of nextVideoStream.getAudioTracks()) {
        audioTrack.stop();
      }
      if (!nextTrack) return;

      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(nextTrack);
      }
      for (const oldTrack of localStream.value.getVideoTracks()) {
        localStream.value.removeTrack(oldTrack);
        oldTrack.stop();
      }
      nextTrack.enabled = session.cameraEnabled;
      localStream.value.addTrack(nextTrack);
      session.facingMode = nextFacing;
    } catch (err) {
      logger.warn('rtc', 'switch_camera', '切换前后摄像头失败', undefined, err);
    }
  }

  function setMinimized(minimized: boolean): void {
    if (session.state === 'idle' || session.state === 'ended') return;
    session.minimized = minimized;
  }

  async function handleWireSignal(wire: CallSignalWirePayload): Promise<void> {
    const meId = mutableDeps.getCurrentUserId();
    const fromUserId = wire.from_user_id;
    if (!meId || !fromUserId || fromUserId === meId) return;

    let msg: CallSignalMessage;
    try {
      const decrypted = await mutableDeps.getCrypto().decrypt(fromUserId, wire.envelope_type, wire.ciphertext);
      msg = parseCallSignalEnvelope(decrypted);
    } catch (err) {
      logger.warn(
        'rtc',
        'decrypt_signal',
        '解密或解析 WebRTC 通话信令失败，已忽略',
        { peer_id: fromUserId, call_id: wire.call_id },
        err
      );
      return;
    }

    switch (msg.signal) {
      case 'offer': {
        if (!msg.sdp) return;

        // Glare collision handling: both sides called each other simultaneously
        if (session.state === 'outgoing' && session.peerId === fromUserId) {
          const isPolite = meId < fromUserId;
          if (!isPolite) {
            logger.info('rtc', 'glare_impolite', '双端同时呼叫冲突：本端为主导方，忽略对端 Offer', {
              peer_id: fromUserId,
              call_id: msg.call_id
            });
            return;
          }
          logger.info('rtc', 'glare_polite', '双端同时呼叫冲突：本端回退并自动接听对端呼叫', {
            peer_id: fromUserId,
            call_id: msg.call_id
          });
          cleanupCallResources();
          const peer = mutableDeps.resolvePeerInfo(fromUserId);
          Object.assign(session, {
            ...createInitialSnapshot(),
            callId: msg.call_id,
            peerId: fromUserId,
            peerName: peer.peerName,
            peerAvatar: peer.peerAvatar,
            mediaKind: msg.media ?? 'audio',
            direction: 'in',
            state: 'incoming',
            cameraEnabled: (msg.media ?? 'audio') === 'video',
            networkQuality: 'connecting'
          });
          pendingOfferSdp = msg.sdp;
          await acceptIncomingCall();
          return;
        }

        // Busy: already in another call
        if (session.state !== 'idle' && session.state !== 'ended') {
          await sendEncryptedSignal(fromUserId, {
            v: 1,
            call_id: msg.call_id,
            signal: 'busy',
            ts: Date.now()
          });
          return;
        }

        clearEndedResetTimer();
        cleanupCallResources();
        const peer = mutableDeps.resolvePeerInfo(fromUserId);
        Object.assign(session, {
          ...createInitialSnapshot(),
          callId: msg.call_id,
          peerId: fromUserId,
          peerName: peer.peerName,
          peerAvatar: peer.peerAvatar,
          mediaKind: msg.media ?? 'audio',
          direction: 'in',
          state: 'incoming',
          cameraEnabled: (msg.media ?? 'audio') === 'video',
          networkQuality: 'connecting'
        });
        pendingOfferSdp = msg.sdp;
        armRingTimeout(msg.call_id);
        getRingtone().startIncoming(mutableDeps.isPeerMuted(fromUserId));
        void refreshSafetyEmojis(fromUserId, msg.call_id);

        void sendEncryptedSignal(fromUserId, {
          v: 1,
          call_id: msg.call_id,
          signal: 'ringing',
          ts: Date.now()
        });
        break;
      }

      case 'ringing': {
        if (session.callId === msg.call_id && session.peerId === fromUserId) {
          logger.info('rtc', 'peer_ringing', '对端已收到加密呼叫并开始振铃', {
            peer_id: fromUserId,
            call_id: msg.call_id
          });
        }
        break;
      }

      case 'answer': {
        if (
          session.callId !== msg.call_id ||
          session.peerId !== fromUserId ||
          !pc ||
          !msg.sdp
        ) {
          return;
        }
        clearRingTimer();
        getRingtone().stopAll();
        session.state = 'connecting';
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
          remoteDescriptionSet = true;
          await flushPendingIceCandidates();
        } catch (err) {
          logger.warn('rtc', 'set_remote_answer', '设置远端 Answer SDP 失败', { call_id: msg.call_id }, err);
          await finishCall('failed', true);
        }
        break;
      }

      case 'ice': {
        if (session.callId !== msg.call_id || session.peerId !== fromUserId || !msg.candidate) {
          return;
        }
        if (pc && remoteDescriptionSet) {
          try {
            await pc.addIceCandidate(msg.candidate);
          } catch (err) {
            logger.warn('rtc', 'add_ice', '添加远端 ICE 候选失败', { call_id: msg.call_id }, err);
          }
        } else {
          pendingIceCandidates.push(msg.candidate);
        }
        break;
      }

      case 'decline': {
        if (session.callId === msg.call_id && session.peerId === fromUserId) {
          await finishCall('declined', false);
        }
        break;
      }

      case 'busy': {
        if (session.callId === msg.call_id && session.peerId === fromUserId) {
          await finishCall('busy', false);
        }
        break;
      }

      case 'hangup': {
        if (session.callId === msg.call_id && session.peerId === fromUserId) {
          await finishCall('remote_hangup', false);
        }
        break;
      }

      case 'renegotiate': {
        if (session.callId === msg.call_id && session.peerId === fromUserId && pc && msg.sdp) {
          try {
            await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendEncryptedSignal(fromUserId, {
              v: 1,
              call_id: msg.call_id,
              signal: 'answer',
              sdp: answer.sdp ?? '',
              ts: Date.now()
            });
          } catch (err) {
            logger.warn('rtc', 'renegotiate', '处理通话重协商失败', { call_id: msg.call_id }, err);
          }
        }
        break;
      }
    }
  }

  async function handleWireSignalResult(result: CallSignalResultWirePayload): Promise<void> {
    if (session.callId !== result.call_id) return;
    if (result.status === 'peer_offline') {
      await finishCall('peer_offline', false);
    } else if (result.status === 'forbidden' || result.status === 'blocked') {
      await finishCall('forbidden', false);
    }
  }

  function handleSessionTeardown(): void {
    if (session.state !== 'idle' && session.state !== 'ended') {
      void finishCall('disconnected', false, false);
    }
    cleanupCallResources();
    resetToIdle();
  }

  return {
    session,
    localStream,
    remoteStream,
    configure,
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    hangupCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    setMinimized,
    handleWireSignal,
    handleWireSignalResult,
    handleSessionTeardown,
    cleanupCallResources,
    resetToIdle,
    getPendingIceCount: () => pendingIceCandidates.length
  };
}

export type WebRTCCallEngine = ReturnType<typeof createWebRTCCallEngine>;

function trCall(key: string, params?: Record<string, unknown>): string {
  const fn = i18n.global.t as (k: string, p?: Record<string, unknown>) => string;
  return params ? fn(key, params) : fn(key);
}

let singletonEngine: WebRTCCallEngine | null = null;

function formatDefaultCallSummary(params: {
  mediaKind: CallMediaKind;
  direction: 'out' | 'in';
  endReason: CallEndReason;
  durationSec: number;
}): string {
  const { mediaKind, direction, endReason, durationSec } = params;
  const mediaLabel = mediaKind === 'video' ? trCall('call.videoCallLabel') : trCall('call.audioCallLabel');
  if (durationSec > 0) {
    return trCall('call.summaryCompleted', {
      media: mediaLabel,
      duration: formatCallDuration(durationSec)
    });
  }
  if (endReason === 'peer_offline') {
    return trCall('call.summaryOffline', { media: mediaLabel });
  }
  if (endReason === 'busy') {
    return trCall('call.summaryBusy', { media: mediaLabel });
  }
  if (endReason === 'declined') {
    return direction === 'out'
      ? trCall('call.summaryDeclinedByPeer', { media: mediaLabel })
      : trCall('call.summaryDeclinedBySelf', { media: mediaLabel });
  }
  if (endReason === 'cancelled') {
    return trCall('call.summaryCancelled', { media: mediaLabel });
  }
  if (endReason === 'timeout') {
    return direction === 'out'
      ? trCall('call.summaryNoAnswer', { media: mediaLabel })
      : trCall('call.summaryMissed', { media: mediaLabel });
  }
  return trCall('call.summaryEnded', { media: mediaLabel });
}

export function useWebRTCCall(): WebRTCCallEngine {
  if (!singletonEngine) {
    singletonEngine = createWebRTCCallEngine({
      getCurrentUserId: () => null,
      resolvePeerInfo: (peerId) => ({ peerId, peerName: `#${peerId}`, peerAvatar: '' }),
      isPeerMuted: () => false,
      getCrypto: () => getCryptoProvider(),
      getSafetySeed: async (peerId, callId) => `${peerId}:${callId}`,
      fetchIceServers: fetchICEServers,
      sendWireSignal: (payload) => chatWSClient.sendCallSignal(payload),
      recordLocalCallSummary: async () => undefined,
      formatSummary: formatDefaultCallSummary
    });
  }
  return singletonEngine;
}

/**
 * Configure the persistent singleton WebRTC engine in place without ever replacing
 * its object reference, so all mounted Vue components and the store share one live state.
 */
export function initWebRTCCallSingleton(
  bindings: {
    getCurrentUserId: () => number | null;
    resolvePeerInfo: (peerId: number) => CallPeerInfo;
    isPeerMuted: (peerId: number) => boolean;
    isConnected?: () => boolean;
    recordLocalCallSummary: (peerId: number, text: string) => Promise<void>;
    onNotify?: (kind: 'info' | 'warning' | 'error', text: string) => void;
  } & Partial<
    Pick<
      WebRTCCallEngineDeps,
      'getCrypto' | 'getSafetySeed' | 'fetchIceServers' | 'sendWireSignal' | 'createPeerConnection' | 'getUserMedia' | 'ringtone' | 'ringTimeoutMs'
    >
  >
): WebRTCCallEngine {
  const engine = useWebRTCCall();
  engine.configure({
    getCurrentUserId: bindings.getCurrentUserId,
    resolvePeerInfo: bindings.resolvePeerInfo,
    isPeerMuted: bindings.isPeerMuted,
    isConnected: bindings.isConnected,
    getCrypto: bindings.getCrypto ?? (() => getCryptoProvider()),
    getSafetySeed:
      bindings.getSafetySeed ??
      (async (peerId, callId) => {
        const signalProvider = getActiveSignalProvider();
        if (signalProvider) {
          try {
            const info = await signalProvider.getSafetyNumber(peerId);
            return info.digits;
          } catch {
            // Fall back to deterministic session seed if safety number unavailable
          }
        }
        const meId = bindings.getCurrentUserId() ?? 0;
        return `${Math.min(meId, peerId)}:${Math.max(meId, peerId)}:${callId}`;
      }),
    fetchIceServers: bindings.fetchIceServers ?? fetchICEServers,
    sendWireSignal: bindings.sendWireSignal ?? ((payload) => chatWSClient.sendCallSignal(payload)),
    recordLocalCallSummary: bindings.recordLocalCallSummary,
    onNotify: bindings.onNotify,
    formatSummary: formatDefaultCallSummary,
    ...(bindings.createPeerConnection ? { createPeerConnection: bindings.createPeerConnection } : {}),
    ...(bindings.getUserMedia ? { getUserMedia: bindings.getUserMedia } : {}),
    ...(bindings.ringtone ? { ringtone: bindings.ringtone } : {}),
    ...(bindings.ringTimeoutMs !== undefined ? { ringTimeoutMs: bindings.ringTimeoutMs } : {})
  });
  return engine;
}
