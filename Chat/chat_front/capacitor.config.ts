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
    allowMixedContent: false,
    captureInput: true,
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
