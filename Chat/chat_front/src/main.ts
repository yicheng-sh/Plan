import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import '@/styles/global.less';
import App from '@/App.vue';
import { router } from '@/router';
import { store } from '@/store';
import { i18n } from '@/i18n/index';
import { initTheme } from '@/composables/useTheme';
import { initFontScale } from '@/composables/useFontScale';
import { setAuthExpiredHandler } from '@/api/http';

initTheme();
initFontScale();

setAuthExpiredHandler(() => {
  void store.dispatch('cleanupSessionRuntime');
  if (router.currentRoute.value.name !== 'login') {
    void router.push({ name: 'login' });
  }
});

const app = createApp(App);
app.use(store);
app.use(router);
app.use(i18n);
app.use(ElementPlus);
app.mount('#app');
