<template>
  <div
    class="chat-shell"
    :class="{
      'mobile-chat-open': activeConversation !== null,
      'is-app-locked': isLocked
    }"
  >
    <ConversationSidebar
      v-if="!isLocked"
      ref="sidebarRef"
      class="shell-sidebar"
      @open-add-contact="openAddContactModal('search')"
      @open-my-qr="openAddContactModal('my-qr')"
      @account-command="handleAccountCommand"
    />

    <ChatWindow
      v-if="!isLocked"
      class="shell-main"
      :conversation="activeConversation"
      @back="handleMobileBack"
      @open-add-contact="openAddContactModal('search')"
    />

    <AddContactDialog
      v-if="addDialogMounted || addDialogVisible"
      v-model="addDialogVisible"
      :initial-mode="addDialogInitialMode"
    />
    <KeyBackupDialog
      v-if="backupDialogMounted || backupDialogVisible"
      v-model="backupDialogVisible"
      :initial-tab="backupInitialTab"
    />
    <DeviceKeyConflictDialog @open-import-backup="handleOpenImportFromConflict" />
    <PrivacySettingsDialog v-if="privacyDialogMounted || privacyDialogVisible" v-model="privacyDialogVisible" />
    <SettingsDialog
      v-if="settingsDialogMounted || settingsDialogVisible"
      v-model="settingsDialogVisible"
      @open-backup="handleOpenBackupFromSettings"
    />
    <AccountDialogs v-if="accountDialogsMounted" ref="accountDialogsRef" />
    <CallOverlay v-if="callEngine.session.state !== 'idle'" />
    <PrivacyOverlay />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import ConversationSidebar from '@/components/ConversationSidebar.vue';
import ChatWindow from '@/components/ChatWindow.vue';
import DeviceKeyConflictDialog from '@/components/DeviceKeyConflictDialog.vue';
import PrivacyOverlay from '@/components/PrivacyOverlay.vue';
import { useBurnTimer } from '@/composables/useBurnTimer';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { useMobileViewport } from '@/composables/useMobileViewport';
import { useWebRTCCall } from '@/composables/useWebRTCCall';
import { extractApiErrorMessage } from '@/api/http';
import type { UserProfile } from '@/types/auth';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';
import { NATIVE_BACK_EVENT } from '@/utils/nativePlatform';
import { canMarkConversationAsRead } from '@/utils/readVisibility';
import { logger } from '@/utils/logger';

const AddContactDialog = defineAsyncComponent(() => import('@/components/AddContactDialog.vue'));
const KeyBackupDialog = defineAsyncComponent(() => import('@/components/KeyBackupDialog.vue'));
const PrivacySettingsDialog = defineAsyncComponent(() => import('@/components/PrivacySettingsDialog.vue'));
const SettingsDialog = defineAsyncComponent(() => import('@/components/SettingsDialog.vue'));
const AccountDialogs = defineAsyncComponent(() => import('@/components/AccountDialogs.vue'));
const CallOverlay = defineAsyncComponent(() => import('@/components/CallOverlay.vue'));

interface AccountDialogsHandle {
  openProfile: () => void;
  openPassword: () => void;
  openLogout: () => void;
  openDeleteAccount: () => void;
}

const { t } = useI18n();
const store = useStore();
const callEngine = useWebRTCCall();
const addDialogVisible = ref(false);
const addDialogMounted = ref(false);
const addDialogInitialMode = ref<'search' | 'my-qr' | 'scan-qr'>('search');

function openAddContactModal(mode: 'search' | 'my-qr' | 'scan-qr' = 'search'): void {
  addDialogInitialMode.value = mode;
  addDialogVisible.value = true;
}
const backupDialogVisible = ref(false);
const backupDialogMounted = ref(false);
const backupInitialTab = ref<'export' | 'import'>('export');
const privacyDialogVisible = ref(false);
const privacyDialogMounted = ref(false);
const settingsDialogVisible = ref(false);
const settingsDialogMounted = ref(false);
const accountDialogsMounted = ref(false);
const pendingAccountCommand = ref<'profile' | 'password' | 'logout' | 'delete_account' | null>(null);
const accountDialogsRef = ref<AccountDialogsHandle | null>(null);
const sidebarRef = ref<InstanceType<typeof ConversationSidebar>>();

useMobileViewport();

watch(addDialogVisible, (v) => {
  if (v) addDialogMounted.value = true;
});
watch(backupDialogVisible, (v) => {
  if (v) backupDialogMounted.value = true;
});
watch(privacyDialogVisible, (v) => {
  if (v) privacyDialogMounted.value = true;
});
watch(settingsDialogVisible, (v) => {
  if (v) settingsDialogMounted.value = true;
});
watch(accountDialogsRef, (inst) => {
  if (!inst || !pendingAccountCommand.value) return;
  const cmd = pendingAccountCommand.value;
  pendingAccountCommand.value = null;
  if (cmd === 'profile') inst.openProfile();
  else if (cmd === 'password') inst.openPassword();
  else if (cmd === 'logout') inst.openLogout();
  else if (cmd === 'delete_account') inst.openDeleteAccount();
});

const { isLocked, lockNow } = usePrivacyGuard(true);

function handleSyncReadState(): void {
  if (canMarkConversationAsRead(isLocked.value)) {
    void store.dispatch('syncActiveConversationReadState');
  }
}

watch(isLocked, (locked) => {
  if (!locked) {
    handleSyncReadState();
  }
});

useBurnTimer(
  () => (store.getters.currentUser as UserProfile | null)?.id,
  async (expired: LocalMessage[]) => {
    await store.dispatch('handleBurnMessagesExpired', expired);
  },
  () => store.state.activePeerId as number | null
);

const activeConversation = computed(
  () => store.getters.activeConversation as LocalConversation | null
);

function triggerAccountDialog(cmd: 'profile' | 'password' | 'logout' | 'delete_account'): void {
  accountDialogsMounted.value = true;
  if (accountDialogsRef.value) {
    if (cmd === 'profile') accountDialogsRef.value.openProfile();
    else if (cmd === 'password') accountDialogsRef.value.openPassword();
    else if (cmd === 'logout') accountDialogsRef.value.openLogout();
    else if (cmd === 'delete_account') accountDialogsRef.value.openDeleteAccount();
    return;
  }
  pendingAccountCommand.value = cmd;
}

function handleAccountCommand(command: string): void {
  if (
    command === 'profile' ||
    command === 'password' ||
    command === 'logout' ||
    command === 'delete_account'
  ) {
    triggerAccountDialog(command);
  } else if (command === 'backup') {
    backupInitialTab.value = 'export';
    backupDialogMounted.value = true;
    backupDialogVisible.value = true;
  } else if (command === 'privacy') {
    privacyDialogMounted.value = true;
    privacyDialogVisible.value = true;
  } else if (command === 'settings') {
    settingsDialogMounted.value = true;
    settingsDialogVisible.value = true;
  } else if (command === 'lock_now') {
    lockNow();
  }
}

function handleMobileBack(): void {
  void store.dispatch('selectConversation', null);
}

function handleOpenBackupFromSettings(): void {
  settingsDialogVisible.value = false;
  backupInitialTab.value = 'export';
  backupDialogMounted.value = true;
  backupDialogVisible.value = true;
}

function handleOpenImportFromConflict(): void {
  backupInitialTab.value = 'import';
  backupDialogMounted.value = true;
  backupDialogVisible.value = true;
}

function handleBrowserOnline(): void {
  void store.dispatch('syncRemoteContactsIfNeeded');
  void store.dispatch('flushQueuedMessages');
}

function handleGlobalSearchShortcut(event: KeyboardEvent): void {
  if (isLocked.value) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    sidebarRef.value?.focusSearch();
    return;
  }
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      sidebarRef.value?.stepActiveConversation(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      sidebarRef.value?.stepActiveConversation(-1);
    }
  }
}

function handleNativeBack(event: Event): void {
  if (event.defaultPrevented) return;
  if (addDialogVisible.value) {
    addDialogVisible.value = false;
    event.preventDefault();
    return;
  }
  if (backupDialogVisible.value) {
    backupDialogVisible.value = false;
    event.preventDefault();
    return;
  }
  if (privacyDialogVisible.value) {
    privacyDialogVisible.value = false;
    event.preventDefault();
    return;
  }
  if (settingsDialogVisible.value) {
    settingsDialogVisible.value = false;
    event.preventDefault();
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalSearchShortcut);
  window.addEventListener(NATIVE_BACK_EVENT, handleNativeBack);
  window.addEventListener('online', handleBrowserOnline);
  document.addEventListener('visibilitychange', handleSyncReadState);
  window.addEventListener('focus', handleSyncReadState);
  try {
    await store.dispatch('initCryptoKeys');
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('account.workspaceInitFailed')));
    logger.warn('chat_view', 'init_crypto', '初始化加密密钥失败', undefined, err);
  }
  try {
    await store.dispatch('loadWorkspaceData');
  } catch (err) {
    logger.warn('chat_view', 'init_workspace', '初始化工作区失败', undefined, err);
  }
  store.dispatch('connectWebSocket');
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalSearchShortcut);
  window.removeEventListener(NATIVE_BACK_EVENT, handleNativeBack);
  window.removeEventListener('online', handleBrowserOnline);
  document.removeEventListener('visibilitychange', handleSyncReadState);
  window.removeEventListener('focus', handleSyncReadState);
  store.dispatch('disconnectWebSocket');
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.chat-shell {
  width: 100%;
  height: var(--app-dvh, 100dvh);
  display: flex;
  overflow: hidden;
  padding-left: env(safe-area-inset-left);
  padding-right: env(safe-area-inset-right);
}

@media (max-width: 767px) {
  .chat-shell {
    position: relative;
    display: block;

    .shell-sidebar {
      position: absolute;
      inset: 0;
      z-index: 1;
      transition:
        transform 260ms @ease-out-expo,
        opacity 260ms ease;
      will-change: transform;
    }

    .shell-main {
      position: absolute;
      inset: 0;
      z-index: 2;
      transform: translateX(100%);
      pointer-events: none;
      box-shadow: none;
      transition:
        transform 260ms @ease-out-expo,
        box-shadow 260ms ease;
      will-change: transform;
    }

    &.mobile-chat-open {
      .shell-sidebar {
        transform: translateX(-24%);
        opacity: 0.88;
        pointer-events: none;
      }

      .shell-main {
        transform: translateX(0);
        pointer-events: auto;
        box-shadow: -12px 0 32px rgba(0, 0, 0, 0.22);
      }
    }
  }
}
</style>
