import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';

const proxyHttpTarget = process.env.VITE_PROXY_HTTP_TARGET || 'http://127.0.0.1:8090';
const proxyWsTarget = process.env.VITE_PROXY_WS_TARGET || proxyHttpTarget.replace(/^http/i, 'ws');

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src')
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: proxyHttpTarget,
        changeOrigin: true
      },
      '/ws': {
        target: proxyWsTarget,
        ws: true
      }
    }
  }
});
