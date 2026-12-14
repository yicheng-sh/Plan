import QRCode from 'qrcode';
import { FingerprintGenerator } from '@privacyresearch/libsignal-protocol-typescript';
import type { SafetyNumberInfo } from '@/types/crypto';
import { arrayBufferToBase64 } from '@/crypto/encoding';

const SIGNAL_FINGERPRINT_ITERATIONS = 5200;

export function formatSafetyNumberGroups(digits: string): string[] {
  const clean = digits.replace(/\D/g, '');
  const groups: string[] = [];
  for (let i = 0; i < clean.length; i += 5) {
    groups.push(clean.slice(i, i + 5));
  }
  return groups;
}

/**
 * Generates Signal's official 60-digit symmetric Safety Number + QR code Data URL.
 * Produces identical 60 digits on both local and remote devices.
 */
export async function computeSafetyNumber(params: {
  localUserId: number;
  localIdentityPubKey: ArrayBuffer;
  peerUserId: number;
  peerIdentityPubKey: ArrayBuffer;
}): Promise<SafetyNumberInfo> {
  const generator = new FingerprintGenerator(SIGNAL_FINGERPRINT_ITERATIONS);
  const digits = await generator.createFor(
    String(params.localUserId),
    params.localIdentityPubKey,
    String(params.peerUserId),
    params.peerIdentityPubKey
  );

  const groups = formatSafetyNumberGroups(digits);
  const qrPayload = JSON.stringify({
    v: 1,
    safety_number: digits,
    participants: [params.localUserId, params.peerUserId].sort((a, b) => a - b)
  });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, {
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M'
  });

  return {
    digits,
    groups,
    qrDataUrl,
    peerIdentityPubB64: arrayBufferToBase64(params.peerIdentityPubKey)
  };
}
