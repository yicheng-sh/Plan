import { afterEach, describe, expect, it, vi } from 'vitest';
import { PassthroughCryptoProvider } from '@/crypto/passthroughProvider';
import {
  deriveCallSafetyEmojis,
  formatCallDuration,
  packCallSignalEnvelope,
  parseCallSignalEnvelope
} from '@/crypto/callSignalParser';
import {
  CALL_RING_TIMEOUT_MS,
  createWebRTCCallEngine,
  type WebRTCCallEngine
} from '@/composables/useWebRTCCall';
import type { CallSignalWirePayload } from '@/types/call';

interface FakeTrack {
  kind: 'audio' | 'video';
  enabled: boolean;
  stopped: boolean;
  stop: () => void;
}

class FakeMediaStream {
  private readonly tracks: FakeTrack[];
  constructor(tracks: FakeTrack[]) {
    this.tracks = tracks;
  }
  getTracks(): FakeTrack[] {
    return this.tracks;
  }
  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  addTrack(t: FakeTrack): void {
    this.tracks.push(t);
  }
  removeTrack(t: FakeTrack): void {
    const idx = this.tracks.indexOf(t);
    if (idx >= 0) this.tracks.splice(idx, 1);
  }
}

class FakeRTCPeerConnection {
  iceConnectionState: RTCIceConnectionState = 'new';
  connectionState: RTCPeerConnectionState = 'new';
  onicecandidate: ((e: { candidate: RTCIceCandidate | null }) => void) | null = null;
  ontrack: ((e: { track: MediaStreamTrack; streams: MediaStream[] }) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  addedIceCandidates: RTCIceCandidateInit[] = [];
  closed = false;

  addTrack(): RTCRtpSender {
    return {} as RTCRtpSender;
  }
  getSenders(): RTCRtpSender[] {
    return [];
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'v=0\r\nm=audio 9 RTP/SAVPF 111\r\n' };
  }
  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'v=0\r\nm=audio 9 RTP/SAVPF 111\r\n' };
  }
  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }
  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
  }
  async addIceCandidate(cand: RTCIceCandidateInit): Promise<void> {
    if (!this.remoteDescription) {
      throw new Error('Cannot add ICE candidate before remoteDescription is set');
    }
    this.addedIceCandidates.push(cand);
  }
  close(): void {
    this.closed = true;
    this.connectionState = 'closed';
  }
  simulateConnected(): void {
    this.iceConnectionState = 'connected';
    this.connectionState = 'connected';
    this.oniceconnectionstatechange?.();
  }
}

function makeFakeStream(withVideo: boolean): { stream: MediaStream; tracks: FakeTrack[] } {
  const tracks: FakeTrack[] = [
    {
      kind: 'audio',
      enabled: true,
      stopped: false,
      stop() {
        this.stopped = true;
      }
    }
  ];
  if (withVideo) {
    tracks.push({
      kind: 'video',
      enabled: true,
      stopped: false,
      stop() {
        this.stopped = true;
      }
    });
  }
  return { stream: new FakeMediaStream(tracks) as unknown as MediaStream, tracks };
}

function createHarness(userId: number, ringTimeoutMs = CALL_RING_TIMEOUT_MS) {
  const crypto = new PassthroughCryptoProvider();
  const sentSignals: CallSignalWirePayload[] = [];
  const recordedSummaries: Array<{ peerId: number; text: string }> = [];
  const createdPCs: FakeRTCPeerConnection[] = [];
  const createdTracks: FakeTrack[] = [];

  const engine = createWebRTCCallEngine({
    getCurrentUserId: () => userId,
    resolvePeerInfo: (peerId) => ({ peerId, peerName: `Peer_${peerId}`, peerAvatar: '' }),
    isPeerMuted: () => false,
    getCrypto: () => crypto,
    getSafetySeed: async (peerId) => `safety-${Math.min(userId, peerId)}-${Math.max(userId, peerId)}`,
    fetchIceServers: async () => [{ urls: ['stun:stun.test:19302'] }],
    sendWireSignal: (payload) => {
      sentSignals.push(payload);
      return true;
    },
    recordLocalCallSummary: async (peerId, text) => {
      recordedSummaries.push({ peerId, text });
    },
    formatSummary: ({ mediaKind, endReason, durationSec }) =>
      durationSec > 0 ? `${mediaKind}:${formatCallDuration(durationSec)}` : `${mediaKind}:${endReason}`,
    createPeerConnection: () => {
      const pc = new FakeRTCPeerConnection();
      createdPCs.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
    getUserMedia: async (constraints) => {
      const { stream, tracks } = makeFakeStream(Boolean(constraints.video));
      createdTracks.push(...tracks);
      return stream;
    },
    ringtone: {
      startIncoming: vi.fn(),
      startOutgoing: vi.fn(),
      stopAll: vi.fn()
    },
    ringTimeoutMs
  });

  return { engine, crypto, sentSignals, recordedSummaries, createdPCs, createdTracks };
}

async function relayAll(
  fromUserId: number,
  sent: CallSignalWirePayload[],
  target: WebRTCCallEngine
): Promise<void> {
  while (sent.length > 0) {
    const frame = sent.shift()!;
    await target.handleWireSignal({
      ...frame,
      from_user_id: fromUserId
    });
  }
}

describe('V1.5 Stage 2: Signal-encrypted WebRTC call engine & state machine', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('validates callSignalParser & deterministic 4-emoji safety code derivation', () => {
    const carrier = packCallSignalEnvelope({
      v: 1,
      call_id: 'call-100',
      signal: 'offer',
      media: 'video',
      sdp: 'v=0',
      ts: 1700000000000
    });
    const parsed = parseCallSignalEnvelope(carrier);
    expect(parsed.call_id).toBe('call-100');
    expect(parsed.signal).toBe('offer');
    expect(parsed.media).toBe('video');

    expect(() =>
      parseCallSignalEnvelope({
        v: 1,
        type: 'text',
        text: 'not a call',
        reply_to: null,
        burn_ttl: 0,
        view_once: false
      })
    ).toThrow();

    const e1 = deriveCallSafetyEmojis('123456789012345678901234567890');
    const e2 = deriveCallSafetyEmojis('123456789012345678901234567890');
    expect(e1).toHaveLength(4);
    expect(e1).toEqual(e2);
    expect(formatCallDuration(204)).toBe('03:24');
  });

  it('completes full call -> ring -> early ICE queue -> accept -> connect -> hangup & releases all tracks', async () => {
    const alice = createHarness(1);
    const bob = createHarness(2);

    // 1. Alice starts video call to Bob
    const started = await alice.engine.startCall(
      { peerId: 2, peerName: 'Bob', peerAvatar: '' },
      'video'
    );
    expect(started).toBe(true);
    expect(alice.engine.session.state).toBe('outgoing');
    expect(alice.sentSignals).toHaveLength(1);

    // Deliver encrypted Offer to Bob
    const callId = alice.engine.session.callId;
    await relayAll(1, alice.sentSignals, bob.engine);
    expect(bob.engine.session.state).toBe('incoming');
    expect(bob.engine.session.callId).toBe(callId);
    // Bob sent encrypted 'ringing' back
    expect(bob.sentSignals).toHaveLength(1);
    await relayAll(2, bob.sentSignals, alice.engine);

    // 2. Early ICE candidates arrive on Bob BEFORE Bob accepts & sets remoteDescription
    const encIce1 = await alice.crypto.encrypt(
      2,
      packCallSignalEnvelope({
        v: 1,
        call_id: callId,
        signal: 'ice',
        candidate: { candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 50000 typ host', sdpMid: '0' },
        ts: Date.now()
      })
    );
    const encIce2 = await alice.crypto.encrypt(
      2,
      packCallSignalEnvelope({
        v: 1,
        call_id: callId,
        signal: 'ice',
        candidate: { candidate: 'candidate:2 1 UDP 2122252542 192.0.2.2 50001 typ srflx', sdpMid: '0' },
        ts: Date.now()
      })
    );
    await bob.engine.handleWireSignal({
      call_id: callId,
      from_user_id: 1,
      envelope_type: encIce1.envelopeType,
      ciphertext: encIce1.ciphertext
    });
    await bob.engine.handleWireSignal({
      call_id: callId,
      from_user_id: 1,
      envelope_type: encIce2.envelopeType,
      ciphertext: encIce2.ciphertext
    });
    expect(bob.engine.getPendingIceCount()).toBe(2);

    // 3. Bob accepts -> sets remoteDescription and flushes both buffered ICE candidates in exact order
    const accepted = await bob.engine.acceptIncomingCall();
    expect(accepted).toBe(true);
    expect(bob.engine.getPendingIceCount()).toBe(0);
    expect(bob.createdPCs[0].addedIceCandidates).toHaveLength(2);
    expect(bob.createdPCs[0].addedIceCandidates[0].candidate).toContain('192.0.2.1');
    expect(bob.createdPCs[0].addedIceCandidates[1].candidate).toContain('192.0.2.2');

    // Deliver encrypted Answer back to Alice & simulate DTLS-SRTP connected
    await relayAll(2, bob.sentSignals, alice.engine);
    alice.createdPCs[0].simulateConnected();
    bob.createdPCs[0].simulateConnected();

    expect(alice.engine.session.state).toBe('connected');
    expect(bob.engine.session.state).toBe('connected');
    expect(alice.engine.session.safetyEmojis).toHaveLength(4);
    expect(alice.engine.session.safetyEmojis).toEqual(bob.engine.session.safetyEmojis);

    // 4. Mute toggle updates audio track enabled state
    expect(alice.engine.toggleMute()).toBe(true);
    expect(alice.createdTracks.find((t) => t.kind === 'audio')?.enabled).toBe(false);

    // 5. Alice hangs up -> both sides stop ALL tracks, close PCs, and write local summaries
    await alice.engine.hangupCall();
    await relayAll(1, alice.sentSignals, bob.engine);

    expect(alice.engine.session.state).toBe('ended');
    expect(bob.engine.session.state).toBe('ended');
    expect(alice.createdPCs[0].closed).toBe(true);
    expect(bob.createdPCs[0].closed).toBe(true);
    expect(alice.createdTracks.every((t) => t.stopped)).toBe(true);
    expect(bob.createdTracks.every((t) => t.stopped)).toBe(true);
    expect(alice.recordedSummaries).toHaveLength(1);
    expect(bob.recordedSummaries).toHaveLength(1);
  });

  it('resolves Glare deterministically (lower userId yields and accepts) and replies busy to third-party calls', async () => {
    const alice = createHarness(10); // polite (10 < 20)
    const bob = createHarness(20); // impolite (20 > 10)
    const carol = createHarness(30);

    // Simultaneous outgoing offers (Glare!)
    await alice.engine.startCall({ peerId: 20, peerName: 'Bob', peerAvatar: '' }, 'audio');
    await bob.engine.startCall({ peerId: 10, peerName: 'Alice', peerAvatar: '' }, 'audio');
    const bobCallId = bob.engine.session.callId;

    const aliceOffer = alice.sentSignals.shift()!;
    const bobOffer = bob.sentSignals.shift()!;

    // Impolite Bob ignores Alice's colliding offer
    await bob.engine.handleWireSignal({ ...aliceOffer, from_user_id: 10 });
    expect(bob.engine.session.state).toBe('outgoing');
    expect(bob.engine.session.callId).toBe(bobCallId);

    // Polite Alice yields outgoing offer and auto-accepts Bob's offer
    await alice.engine.handleWireSignal({ ...bobOffer, from_user_id: 20 });
    expect(alice.engine.session.callId).toBe(bobCallId);
    expect(alice.engine.session.state).toBe('connecting');

    // Deliver Alice's answer to Bob -> both connect on bobCallId!
    await relayAll(10, alice.sentSignals, bob.engine);
    alice.createdPCs[alice.createdPCs.length - 1].simulateConnected();
    bob.createdPCs[0].simulateConnected();
    expect(alice.engine.session.state).toBe('connected');
    expect(bob.engine.session.state).toBe('connected');

    // Carol calls Bob while Bob is busy -> Bob automatically sends encrypted 'busy' without disturbing Bob's active call
    await carol.engine.startCall({ peerId: 20, peerName: 'Bob', peerAvatar: '' }, 'audio');
    await relayAll(30, carol.sentSignals, bob.engine);
    expect(bob.engine.session.state).toBe('connected');
    expect(bob.sentSignals).toHaveLength(1);

    await relayAll(20, bob.sentSignals, carol.engine);
    expect(carol.engine.session.state).toBe('ended');
    expect(carol.engine.session.endReason).toBe('busy');
    expect(carol.createdTracks.every((t) => t.stopped)).toBe(true);
  });

  it('auto-terminates after 45s ring timeout and handles peer_offline with zero leaked tracks', async () => {
    vi.useFakeTimers();
    const alice = createHarness(1, CALL_RING_TIMEOUT_MS);

    await alice.engine.startCall({ peerId: 2, peerName: 'Bob', peerAvatar: '' }, 'audio');
    expect(alice.engine.session.state).toBe('outgoing');
    expect(alice.createdTracks.every((t) => !t.stopped)).toBe(true);

    // Advance 45 seconds -> timeout fires
    await vi.advanceTimersByTimeAsync(CALL_RING_TIMEOUT_MS + 50);

    expect(alice.engine.session.state).toBe('ended');
    expect(alice.engine.session.endReason).toBe('timeout');
    expect(alice.createdTracks.every((t) => t.stopped)).toBe(true);
    expect(alice.createdPCs[0].closed).toBe(true);
    expect(alice.recordedSummaries).toHaveLength(1);

    // Advance auto-reset delay -> back to idle
    await vi.advanceTimersByTimeAsync(2000);
    expect(alice.engine.session.state).toBe('idle');

    // Peer offline result test
    await alice.engine.startCall({ peerId: 3, peerName: 'Carol', peerAvatar: '' }, 'audio');
    await alice.engine.handleWireSignalResult({
      call_id: alice.engine.session.callId,
      to_user_id: 3,
      status: 'peer_offline'
    });
    expect(alice.engine.session.state).toBe('ended');
    expect(alice.engine.session.endReason).toBe('peer_offline');
    expect(alice.createdTracks.every((t) => t.stopped)).toBe(true);
  });
});
