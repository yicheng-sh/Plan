import { PassthroughCryptoProvider } from '@/crypto/passthroughProvider';
import type { CryptoProvider } from '@/crypto/types';

let activeProvider: CryptoProvider = new PassthroughCryptoProvider();

export function getCryptoProvider(): CryptoProvider {
  return activeProvider;
}

export function setCryptoProvider(provider: CryptoProvider): void {
  activeProvider = provider;
}

export type { CryptoProvider, EncryptedEnvelope } from '@/crypto/types';
