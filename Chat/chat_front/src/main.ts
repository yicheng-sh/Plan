import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import '@/styles/global.less';
import App from '@/App.vue';
import { router } from '@/router';
import { store } from '@/store';
import { setAuthExpiredHandler } from '@/api/http';

setAuthExpiredHandler(() => {
  store.commit('CLEAR_SESSION');
  if (router.currentRoute.value.name !== 'login') {
    void router.push({ name: 'login' });
  }
});

const app = createApp(App);
app.use(store);
app.use(router);
app.use(ElementPlus);
app.mount('#app');
