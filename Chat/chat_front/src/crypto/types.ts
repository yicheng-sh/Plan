import type { MessagePlaintext } from '@/types/message';

export interface EncryptedEnvelope {
  envelopeType: 1 | 2;
  ciphertext: string;
}

/**
 * CryptoProvider abstracts message encryption/decryption so Module 3's passthrough
 * can be seamlessly swapped for real Signal Protocol (X3DH + Double Ratchet) in Module 4.
 */
export interface CryptoProvider {
  readonly name: string;
  encrypt(peerId: number, plaintext: MessagePlaintext): Promise<EncryptedEnvelope>;
  decrypt(peerId: number, envelopeType: number, ciphertext: string): Promise<MessagePlaintext>;
}
