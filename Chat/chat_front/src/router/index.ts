import { createRouter, createWebHistory, RouteRecordRaw } from 'vue-router';
import { store } from '@/store';
import LoginView from '@/views/LoginView.vue';
import ChatView from '@/views/ChatView.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { guestOnly: true }
  },
  {
    path: '/',
    name: 'home',
    component: ChatView,
    meta: { requiresAuth: true }
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/'
  }
];

export const router = createRouter({
  history: createWebHistory(),
  routes
});

router.beforeEach(async (to) => {
  if (!store.state.initialized) {
    await store.dispatch('restoreSession');
  }

  const isAuth = store.getters.isAuthenticated as boolean;
  if (to.meta.requiresAuth && !isAuth) {
    return { name: 'login' };
  }
  if (to.meta.guestOnly && isAuth) {
    return { name: 'home' };
  }
  return true;
});
