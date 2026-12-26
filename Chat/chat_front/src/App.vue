<template>
  <router-view v-slot="{ Component }">
    <Transition name="route-fade" mode="out-in">
      <component :is="Component" />
    </Transition>
  </router-view>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { useWebRTCCall } from '@/composables/useWebRTCCall';
import { hideNativeSplash, initNativeAppBridge } from '@/utils/nativePlatform';

const store = useStore();
const { t } = useI18n();
const callEngine = useWebRTCCall();
const { setBackgroundBlurActive, evaluateIdleLockNow } = usePrivacyGuard(false);

let disposeNativeBridge: (() => void) | null = null;

onMounted(async () => {
  disposeNativeBridge = await initNativeAppBridge({
    onBackground: () => {
      setBackgroundBlurActive(true);
    },
    onForeground: () => {
      setBackgroundBlurActive(false);
      evaluateIdleLockNow();
    },
    hasExpandedCall: () =>
      callEngine.session.state !== 'idle' && !callEngine.session.minimized,
    minimizeCall: () => {
      callEngine.setMinimized(true);
    },
    hasActiveConversation: () => store.state.activePeerId !== null,
    exitActiveConversation: () => {
      void store.dispatch('selectConversation', null);
    },
    showExitPrompt: () => {
      ElMessage.info(t('native.pressBackAgainToMinimize'));
    }
  });
  await hideNativeSplash();
});

onBeforeUnmount(() => {
  if (disposeNativeBridge) {
    disposeNativeBridge();
    disposeNativeBridge = null;
  }
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.route-fade-enter-active {
  transition:
    opacity 180ms @ease-out-expo,
    transform 180ms @ease-out-expo;
}

.route-fade-leave-active {
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.route-fade-enter-from {
  opacity: 0;
  transform: scale(0.992);
}

.route-fade-leave-to {
  opacity: 0;
  transform: scale(0.996);
}
</style>
