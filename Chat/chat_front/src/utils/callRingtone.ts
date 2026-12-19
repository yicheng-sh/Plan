/**
 * Pure WebAudio synthesized call tones (zero external mp3 files).
 * Respects muted / autoplay restrictions gracefully without throwing.
 */

let toneAudioCtx: AudioContext | null = null;
let toneTimer: ReturnType<typeof setInterval> | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!toneAudioCtx || toneAudioCtx.state === 'closed') {
    toneAudioCtx = new Ctor();
  }
  if (toneAudioCtx.state === 'suspended') {
    void toneAudioCtx.resume().catch(() => undefined);
  }
  return toneAudioCtx;
}

function playDualToneBurst(freqA: number, freqB: number, durationMs: number, gainPeak: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const dur = durationMs / 1000;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    gain.connect(ctx.destination);

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'sine';
    oscB.type = 'sine';
    oscA.frequency.setValueAtTime(freqA, now);
    oscB.frequency.setValueAtTime(freqB, now);
    oscA.connect(gain);
    oscB.connect(gain);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + dur + 0.02);
    oscB.stop(now + dur + 0.02);
  } catch {
    // Ignore browser autoplay restrictions silently
  }
}

export function startIncomingRingtone(muted = false): void {
  stopAllCallTones();
  if (muted) return;
  const ring = () => {
    playDualToneBurst(523.25, 659.25, 220, 0.08);
    setTimeout(() => playDualToneBurst(659.25, 783.99, 260, 0.07), 260);
  };
  ring();
  toneTimer = setInterval(ring, 2400);
}

export function startOutgoingRingback(muted = false): void {
  stopAllCallTones();
  if (muted) return;
  const pulse = () => {
    playDualToneBurst(440, 480, 480, 0.045);
  };
  pulse();
  toneTimer = setInterval(pulse, 3000);
}

export function stopAllCallTones(): void {
  if (toneTimer) {
    clearInterval(toneTimer);
    toneTimer = null;
  }
}
