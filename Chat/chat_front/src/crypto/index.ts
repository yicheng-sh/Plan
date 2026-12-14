import { PassthroughCryptoProvider } from '@/crypto/passthroughProvider';
import { SignalCryptoProvider } from '@/crypto/signalProvider';
import type { CryptoProvider } from '@/crypto/types';
import type { IdentityChangedCallback } from '@/crypto/dexieSignalStore';
import { getChatLocalDB } from '@/db/index';

let activeProvider: CryptoProvider = new PassthroughCryptoProvider();
let activeSignalProvider: SignalCryptoProvider | null = null;

export function getCryptoProvider(): CryptoProvider {
  return activeProvider;
}

export function getActiveSignalProvider(): SignalCryptoProvider | null {
  return activeSignalProvider;
}

export function setCryptoProvider(provider: CryptoProvider): void {
  activeProvider = provider;
  activeSignalProvider = provider instanceof SignalCryptoProvider ? provider : null;
}

/**
 * Activates the production Signal Protocol provider for the logged-in user.
 */
export function activateSignalCryptoForUser(
  userId: number,
  onIdentityChanged?: IdentityChangedCallback
): SignalCryptoProvider {
  const provider = new SignalCryptoProvider({
    userId,
    db: getChatLocalDB(userId),
    onIdentityChanged
  });
  activeProvider = provider;
  activeSignalProvider = provider;
  return provider;
}

export function resetCryptoProvider(): void {
  activeSignalProvider = null;
  activeProvider = new PassthroughCryptoProvider();
}

export type { CryptoProvider, EncryptedEnvelope } from '@/crypto/types';
export { SignalCryptoProvider } from '@/crypto/signalProvider';
