import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.cipherchat.app',
  appName: 'CipherChat',
  webDir: 'dist',
  server: {
    // Runs Android WebView under a secure HTTPS origin so WebCrypto (crypto.subtle),
    // IndexedDB, and WebRTC (getUserMedia / DTLS-SRTP) all unlock cleanly.
    androidScheme: 'https',
    hostname: 'localhost'
  },
  android: {
    // Keep https://localhost WebView origin for WebCrypto/WebRTC while allowing
    // self-hosted LAN/emulator HTTP/WS nodes by default. Set CAP_ALLOW_MIXED_CONTENT=false
    // when building a strict HTTPS-only production APK.
    allowMixedContent: process.env.CAP_ALLOW_MIXED_CONTENT !== 'false',
    captureInput: true,
    webContentsDebuggingEnabled: false
  },
  ios: {
    // Delegate notch / Dynamic Island & Home Indicator insets exclusively to CSS env(safe-area-inset-*),
    // disable rubber-band outer scrollView bounce, and align dark launch canvas (#0b0f17).
    backgroundColor: '#0b0f17',
    contentInset: 'never',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    scrollEnabled: false,
    webContentsDebuggingEnabled: false
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      launchShowDuration: 350,
      backgroundColor: '#0b0f17',
      showSpinner: false
    },
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true
    }
  }
};

export default config;
