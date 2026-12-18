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
      @open-add-contact="addDialogVisible = true"
      @account-command="handleAccountCommand"
    />

    <ChatWindow
      v-if="!isLocked"
      class="shell-main"
      :conversation="activeConversation"
      @back="handleMobileBack"
    />

    <AddContactDialog v-model="addDialogVisible" />
    <KeyBackupDialog v-model="backupDialogVisible" />
    <PrivacySettingsDialog v-model="privacyDialogVisible" />
    <SettingsDialog
      v-model="settingsDialogVisible"
      @open-backup="handleOpenBackupFromSettings"
    />
    <AccountDialogs ref="accountDialogsRef" />
    <PrivacyOverlay />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import ConversationSidebar from '@/components/ConversationSidebar.vue';
import ChatWindow from '@/components/ChatWindow.vue';
import AddContactDialog from '@/components/AddContactDialog.vue';
import KeyBackupDialog from '@/components/KeyBackupDialog.vue';
import PrivacySettingsDialog from '@/components/PrivacySettingsDialog.vue';
import SettingsDialog from '@/components/SettingsDialog.vue';
import PrivacyOverlay from '@/components/PrivacyOverlay.vue';
import AccountDialogs from '@/components/AccountDialogs.vue';
import { useBurnTimer } from '@/composables/useBurnTimer';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { extractApiErrorMessage } from '@/api/http';
import type { UserProfile } from '@/types/auth';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';
import { logger } from '@/utils/logger';

const { t } = useI18n();
const store = useStore();
const addDialogVisible = ref(false);
const backupDialogVisible = ref(false);
const privacyDialogVisible = ref(false);
const settingsDialogVisible = ref(false);
const accountDialogsRef = ref<InstanceType<typeof AccountDialogs>>();
const sidebarRef = ref<InstanceType<typeof ConversationSidebar>>();

const { isLocked, lockNow } = usePrivacyGuard(true);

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

function handleAccountCommand(command: string): void {
  if (command === 'profile') {
    accountDialogsRef.value?.openProfile();
  } else if (command === 'password') {
    accountDialogsRef.value?.openPassword();
  } else if (command === 'backup') {
    backupDialogVisible.value = true;
  } else if (command === 'privacy') {
    privacyDialogVisible.value = true;
  } else if (command === 'settings') {
    settingsDialogVisible.value = true;
  } else if (command === 'lock_now') {
    lockNow();
  } else if (command === 'logout') {
    accountDialogsRef.value?.openLogout();
  }
}

function handleMobileBack(): void {
  void store.dispatch('selectConversation', null);
}

function handleOpenBackupFromSettings(): void {
  settingsDialogVisible.value = false;
  backupDialogVisible.value = true;
}

function handleGlobalSearchShortcut(event: KeyboardEvent): void {
  if (isLocked.value) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    sidebarRef.value?.focusSearch();
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalSearchShortcut);
  try {
    await store.dispatch('initCryptoKeys');
    await store.dispatch('loadWorkspaceData');
    store.dispatch('connectWebSocket');
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('account.workspaceInitFailed')));
    logger.warn('chat_view', 'init_workspace', '初始化工作区失败', undefined, err);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalSearchShortcut);
  store.dispatch('disconnectWebSocket');
});
</script>

<style scoped lang="less">
.chat-shell {
  width: 100%;
  height: 100dvh;
  display: flex;
  overflow: hidden;
}

@media (max-width: 767px) {
  .chat-shell {
    position: relative;

    .shell-main {
      display: none;
    }

    &.mobile-chat-open {
      .shell-sidebar {
        display: none;
      }

      .shell-main {
        display: flex;
      }
    }
  }
}
</style>
