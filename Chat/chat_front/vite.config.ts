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
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('/node_modules/vue/') ||
            id.includes('/node_modules/@vue/') ||
            id.includes('/node_modules/vue-router/') ||
            id.includes('/node_modules/vuex/') ||
            id.includes('/node_modules/vue-i18n/') ||
            id.includes('/node_modules/@intlify/')
          ) {
            return 'vendor-vue';
          }
          if (
            id.includes('/node_modules/element-plus/') ||
            id.includes('/node_modules/@element-plus/') ||
            id.includes('/node_modules/@popperjs/') ||
            id.includes('/node_modules/async-validator/') ||
            id.includes('/node_modules/dayjs/') ||
            id.includes('/node_modules/lodash-es/')
          ) {
            return 'vendor-element';
          }
          if (
            id.includes('/node_modules/@privacyresearch/') ||
            id.includes('/node_modules/qrcode/')
          ) {
            return 'vendor-crypto';
          }
          if (id.includes('/node_modules/dexie/')) {
            return 'vendor-db';
          }
          return undefined;
        }
      }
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
