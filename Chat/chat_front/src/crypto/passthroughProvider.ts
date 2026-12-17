import type { CryptoProvider, EncryptedEnvelope } from '@/crypto/types';
import { parseDecryptedPlaintext } from '@/crypto/plaintextParser';
import type { MessagePlaintext } from '@/types/message';

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Module 3 temporary JSON Base64 passthrough provider.
 * Will be replaced by real SignalCryptoProvider in Module 4.
 */
export class PassthroughCryptoProvider implements CryptoProvider {
  readonly name = 'passthrough-v1';

  async encrypt(_peerId: number, plaintext: MessagePlaintext): Promise<EncryptedEnvelope> {
    const json = JSON.stringify(plaintext);
    return {
      envelopeType: 2,
      ciphertext: utf8ToBase64(json)
    };
  }

  async decrypt(_peerId: number, _envelopeType: number, ciphertext: string): Promise<MessagePlaintext> {
    const json = base64ToUtf8(ciphertext);
    return parseDecryptedPlaintext(json);
  }
}
