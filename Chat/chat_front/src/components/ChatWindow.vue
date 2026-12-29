<template>
  <section
    class="chat-window"
    @dragover.prevent="onDragOver"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDropFile"
  >
    <Transition name="overlay-fade">
      <div v-if="actions.isDragActive.value && conversation" class="drop-overlay">
        <div class="drop-overlay-card">
          <ChatIcon name="paperclip" :size="22" />
          <span>{{ t('chat.dropHint') }}</span>
        </div>
      </div>
    </Transition>

    <div v-if="!conversation" class="pane-empty">
      <div class="empty-card">
        <div class="empty-icon">
          <ChatIcon name="shield-e2ee" :size="30" :stroke-width="1.7" />
        </div>
        <h2>{{ t('common.appName') }}</h2>
        <p>{{ t('chat.emptyHint') }}</p>
        <div class="empty-actions">
          <button
            type="button"
            class="empty-action-btn primary"
            data-testid="empty-add-contact-btn"
            @click="$emit('open-add-contact')"
          >
            <ChatIcon name="user-plus" :size="15" />
            <span>{{ t('addContact.title') }}</span>
          </button>
          <button
            type="button"
            class="empty-action-btn secondary"
            data-testid="empty-saved-messages-btn"
            @click="handleOpenSavedMessages"
          >
            <ChatIcon name="bookmark" :size="15" />
            <span>{{ t('savedMessages.title') }}</span>
          </button>
        </div>
        <div class="empty-protocol-tag" aria-hidden="true">
          Signal X3DH · Double Ratchet · AES-256-GCM
        </div>
      </div>
    </div>

    <template v-else>
      <ChatHeader
        ref="headerRef"
        :conversation="conversation"
        :peer-initial="peerInitial"
        :status-subtitle="statusSubtitle"
        :is-peer-typing="isPeerTyping"
        :is-peer-online="isPeerOnline"
        :blocked="blocked"
        :is-saved-messages="isSavedMessages"
        :call-busy="callEngine.session.state !== 'idle'"
        :in-chat-search-open="actions.inChatSearchOpen.value"
        :in-chat-search-query="actions.inChatSearchQuery.value"
        :in-chat-match-count="actions.inChatMatches.value.length"
        :in-chat-match-index="actions.inChatMatchIndex.value"
        @back="$emit('back')"
        @burn-select="handleBurnSelect"
        @more-command="actions.handleMoreCommand"
        @open-safety="actions.openSafetyDrawer"
        @start-call="handleStartCall"
        @update:in-chat-search-query="actions.inChatSearchQuery.value = $event"
        @step-search="actions.stepInChatMatch"
        @close-search="actions.closeInChatSearch"
      />

      <Transition name="ws-slide">
        <div v-if="wsState !== 'connected'" class="ws-banner" data-testid="ws-status-banner">
          <span class="ws-pulse-dot" aria-hidden="true" />
          <span>{{ wsState === 'connecting' ? t('chat.wsConnecting') : t('chat.wsDisconnectedQueuedHint') }}</span>
        </div>
      </Transition>

      <Transition name="bar-slide">
        <div v-if="blocked && !isSavedMessages" class="blocked-banner">
          <ChatIcon name="ban" :size="15" />
          <span>{{ t('chat.blockedBanner') }}</span>
        </div>
      </Transition>

      <div class="chat-canvas-stage">
        <!-- 会话置顶消息悬浮毛玻璃胶囊（真正悬浮于消息流之上，滚动时消息在毛玻璃后自然虚化） -->
        <Transition name="pinned-float">
          <div
            v-if="conversation.pinnedMessageId"
            class="pinned-message-bar"
            data-testid="pinned-message-bar"
            role="button"
            tabindex="0"
            @click="actions.handleJumpToMessage(conversation.pinnedMessageId)"
            @keydown.enter.prevent="actions.handleJumpToMessage(conversation.pinnedMessageId)"
          >
            <div class="pinned-bar-inner">
              <span class="pinned-accent-bar" aria-hidden="true" />
              <ChatIcon name="pin" :size="14" class="pinned-bar-icon" />
              <div class="pinned-bar-copy">
                <div class="pinned-bar-label">{{ t('chat.pinnedBarLabel') }}</div>
                <div class="pinned-bar-preview">
                  {{ conversation.pinnedPreview || t('chat.origMsgFallback') }}
                </div>
              </div>
              <button
                type="button"
                class="pinned-unpin-btn"
                data-testid="unpin-banner-btn"
                :aria-label="t('chat.unpinMessage')"
                :title="t('chat.unpinMessage')"
                @click.stop="actions.handleUnpinMessage"
              >
                <ChatIcon name="x" :size="15" />
              </button>
            </div>
          </div>
        </Transition>

        <MessageList
          ref="listRef"
          :conversation="conversation"
          :messages="messages"
          :current-user-id="currentUserId"
          :burn-now-tick="burnNowTick"
          :has-more-history="hasMoreHistory"
          :loading-older="actions.loadingOlder.value"
          :highlighted-msg-id="actions.highlightedMsgId.value"
          :selection-mode="actions.selectionMode.value"
          :selected-ids="actions.selectedIds.value"
          :is-saved-messages="isSavedMessages"
          :is-peer-typing="!isSavedMessages && isPeerTyping"
          :first-unread-msg-id="firstUnreadMsgId"
          :has-pinned-bar="Boolean(conversation.pinnedMessageId)"
          @load-older="actions.handleLoadOlder"
          @jump-to-message="actions.handleJumpToMessage"
          @open-lightbox="actions.handleOpenLightbox"
          @open-safety="actions.openSafetyDrawer"
          @inspect-crypto="actions.openCryptoProof"
          @retry="(m) => store.dispatch('retryFailedMessage', m)"
          @reply="actions.startReply"
          @edit="actions.startEdit"
          @copy="actions.copyMessage"
          @forward="actions.openSingleForward"
          @revoke="actions.handleRevoke"
          @delete-local="actions.handleLocalDelete"
          @toggle-reaction="(p) => store.dispatch('toggleMessageReaction', p)"
          @toggle-pin="actions.handleTogglePinMessage"
          @enter-select="actions.enterSelectionMode"
          @toggle-select="actions.toggleSelection"
        />
      </div>

      <MessageComposer
        ref="composerRef"
        :conversation="conversation"
        :draft-text="actions.draftText.value"
        :reply-target="actions.replyTarget.value"
        :editing-target="actions.editingTarget.value"
        :pending-file="actions.pendingFile.value"
        :is-pending-image="actions.isPendingImage.value"
        :is-pending-video="actions.isPendingVideo.value"
        :pending-caption="actions.pendingCaption.value"
        :pending-view-once="actions.pendingViewOnce.value"
        :pending-compress="actions.pendingCompress.value"
        :uploading-media="actions.uploadingMedia.value"
        :upload-progress="actions.uploadProgress.value"
        :is-recording="actions.isRecording.value"
        :voice-duration-sec="actions.voiceDurationSec.value"
        :uploading-voice="actions.uploadingVoice.value"
        :selection-mode="actions.selectionMode.value"
        :selected-count="actions.selectedIds.value.size"
        :batch-busy="actions.forwardingBusy.value"
        @update:draft-text="actions.draftText.value = $event"
        @update:pending-caption="actions.pendingCaption.value = $event"
        @update:pending-view-once="actions.pendingViewOnce.value = $event"
        @update:pending-compress="actions.pendingCompress.value = $event"
        @draft-input="actions.handleDraftInput"
        @send="actions.handleSend"
        @cancel-reply="actions.replyTarget.value = null"
        @cancel-edit="actions.cancelEdit"
        @stage-file="actions.stageAttachmentFile"
        @clear-pending-file="actions.clearPendingFile"
        @send-media="actions.handleSendMedia"
        @burn-select="handleBurnSelect"
        @start-voice="actions.handleStartVoice"
        @cancel-voice="actions.cancelRecording"
        @finish-voice="actions.handleFinishVoice"
        @batch-forward="actions.openBatchForward"
        @batch-delete="actions.handleBatchDelete"
        @exit-select="actions.exitSelectionMode"
        @edit-last-own="actions.handleEditLastOwnMessage"
        @focus="actions.handleComposerFocus"
      />

      <ForwardDialog
        v-if="actions.forwardDialogVisible.value"
        v-model="actions.forwardDialogVisible.value"
        @select="actions.handleForwardToContact"
      />
      <SessionDetailsDrawer
        v-if="actions.safetyDrawerVisible.value"
        v-model="actions.safetyDrawerVisible.value"
        :conversation="conversation"
        :is-saved-messages="isSavedMessages"
        @locate-message="actions.handleJumpToMessage"
        @open-lightbox="actions.handleOpenLightbox"
      />
      <MediaLightbox
        v-if="actions.lightbox.visible"
        :visible="actions.lightbox.visible"
        :image-url="actions.lightbox.url"
        :file-name="actions.lightbox.fileName"
        :view-once="actions.lightbox.viewOnce"
        @close="actions.handleCloseLightbox"
      />
      <CryptoProofDialog
        v-if="actions.cryptoProofVisible.value"
        v-model="actions.cryptoProofVisible.value"
        :message="actions.cryptoProofTarget.value"
      />
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, toRef } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import ChatHeader from '@/components/chat/ChatHeader.vue';
import MessageList from '@/components/chat/MessageList.vue';
import MessageComposer from '@/components/chat/MessageComposer.vue';
import { useBurnNowTick } from '@/composables/useBurnTimer';
import { useChatWindowActions } from '@/composables/useChatWindowActions';
import { useMobileViewport } from '@/composables/useMobileViewport';
import { useWebRTCCall } from '@/composables/useWebRTCCall';
import { NATIVE_BACK_EVENT } from '@/utils/nativePlatform';
import type { CallMediaKind } from '@/types/call';
import type { UserProfile } from '@/types/auth';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage, PeerPresence, WSConnectionState } from '@/types/message';

const ForwardDialog = defineAsyncComponent(() => import('@/components/ForwardDialog.vue'));
const SessionDetailsDrawer = defineAsyncComponent(() => import('@/components/SessionDetailsDrawer.vue'));
const MediaLightbox = defineAsyncComponent(() => import('@/components/MediaLightbox.vue'));
const CryptoProofDialog = defineAsyncComponent(() => import('@/components/chat/CryptoProofDialog.vue'));

const props = defineProps<{ conversation: LocalConversation | null }>();
defineEmits<{
  (e: 'back'): void;
  (e: 'open-add-contact'): void;
}>();

const { t } = useI18n();
const store = useStore();
const callEngine = useWebRTCCall();
const burnNowTick = useBurnNowTick();
const conversationRef = toRef(props, 'conversation');

const headerRef = ref<InstanceType<typeof ChatHeader> | null>(null);
const listRef = ref<InstanceType<typeof MessageList> | null>(null);
const composerRef = ref<InstanceType<typeof MessageComposer> | null>(null);

const currentUserId = computed(() => (store.getters.currentUser as UserProfile | null)?.id ?? 0);
const isSavedMessages = computed(() => Boolean(props.conversation && currentUserId.value > 0 && props.conversation.peerId === currentUserId.value));
const wsState = computed(() => store.state.wsState as WSConnectionState);
const messages = computed(() => store.getters.activeMessages as LocalMessage[]);
const hasMoreHistory = computed(() => store.getters.activeHasMoreHistory as boolean);
const firstUnreadMsgId = computed(() => store.getters.activeFirstUnreadMsgId as string | null);
const pendingJumpMsgId = computed(() => store.state.jumpToMessageId as string | null);

const peerInitial = computed(() =>
  (
    props.conversation?.remark ||
    props.conversation?.peerNickname ||
    props.conversation?.peerUsername ||
    '?'
  )
    .slice(0, 1)
    .toUpperCase()
);
const blocked = computed(() =>
  props.conversation ? (store.getters.isPeerBlocked as (id: number) => boolean)(props.conversation.peerId) : false
);
const isPeerTyping = computed(() =>
  props.conversation ? (store.getters.isPeerTyping as (id: number) => boolean)(props.conversation.peerId) : false
);
const peerPresence = computed((): PeerPresence | undefined =>
  props.conversation ? (store.getters.peerPresence as (id: number) => PeerPresence | undefined)(props.conversation.peerId) : undefined
);
const isPeerOnline = computed(() => Boolean(peerPresence.value && !peerPresence.value.hidden && peerPresence.value.online));

const statusSubtitle = computed(() => {
  if (!props.conversation) return '';
  if (isPeerTyping.value) return t('chat.typing');
  const p = peerPresence.value;
  if (!p || p.hidden) return `@${props.conversation.peerUsername}`;
  if (p.online) return t('chat.online');
  if (p.last_seen > 0) {
    const d = new Date(p.last_seen);
    return t('chat.lastSeen', {
      time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    });
  }
  return `@${props.conversation.peerUsername}`;
});

const actions = useChatWindowActions({
  conversation: conversationRef,
  messages,
  hasMoreHistory,
  pendingJumpMsgId,
  blocked,
  store,
  t: (k, args) => (args ? t(k, args) : t(k)),
  headerRef,
  listRef,
  composerRef
});

function onDragOver(): void {
  if (props.conversation) actions.isDragActive.value = true;
}
function onDragLeave(e: DragEvent): void {
  if (e.currentTarget === e.target) actions.isDragActive.value = false;
}
function onDropFile(e: DragEvent): void {
  actions.isDragActive.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (props.conversation && file) actions.stageAttachmentFile(file);
}

async function handleOpenSavedMessages(): Promise<void> {
  await store.dispatch('openSavedMessages');
}

async function handleBurnSelect(seconds: number): Promise<void> {
  if (!props.conversation || props.conversation.burnTtlSeconds === seconds) return;
  await store.dispatch('setConversationBurnTtl', { peerId: props.conversation.peerId, burnTtlSeconds: seconds });
}

async function handleStartCall(mediaKind: CallMediaKind): Promise<void> {
  if (!props.conversation || isSavedMessages.value || blocked.value) return;
  await callEngine.startCall(
    {
      peerId: props.conversation.peerId,
      peerName:
        props.conversation.remark ||
        props.conversation.peerNickname ||
        props.conversation.peerUsername,
      peerAvatar: props.conversation.peerAvatar || ''
    },
    mediaKind
  );
}

function handleNativeBack(event: Event): void {
  if (event.defaultPrevented) return;
  if (actions.lightbox.visible) {
    void actions.handleCloseLightbox();
    event.preventDefault();
    return;
  }
  if (actions.cryptoProofVisible.value) {
    actions.cryptoProofVisible.value = false;
    event.preventDefault();
    return;
  }
  if (actions.forwardDialogVisible.value) {
    actions.forwardDialogVisible.value = false;
    event.preventDefault();
    return;
  }
  if (actions.safetyDrawerVisible.value) {
    actions.safetyDrawerVisible.value = false;
    event.preventDefault();
    return;
  }
  if (actions.inChatSearchOpen.value) {
    actions.closeInChatSearch();
    event.preventDefault();
    return;
  }
  if (actions.selectionMode.value) {
    actions.exitSelectionMode();
    event.preventDefault();
  }
}

onMounted(() => {
  window.addEventListener('keydown', actions.handleGlobalShortcut);
  window.addEventListener(NATIVE_BACK_EVENT, handleNativeBack);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', actions.handleGlobalShortcut);
  window.removeEventListener(NATIVE_BACK_EVENT, handleNativeBack);
  actions.cleanup();
});

useMobileViewport({
  syncCssVar: false,
  onKeyboardOpen: () => {
    if (props.conversation && listRef.value?.isNearBottom()) {
      listRef.value.scrollToBottom(true);
    }
  }
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.chat-window {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: @bg-page;
  position: relative;
}

.pane-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background-image: radial-gradient(@canvas-dot 1px, transparent 1px);
  background-size: 22px 22px;
}

.empty-card {
  max-width: 372px;
  padding: 30px 28px 24px;
  border-radius: 26px;
  background: @glass-bg;
  backdrop-filter: blur(20px) saturate(165%);
  -webkit-backdrop-filter: blur(20px) saturate(165%);
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow, @top-highlight;
  text-align: center;
  color: @text-secondary;
  animation: empty-card-enter @dur-slow @ease-out-expo both;

  .empty-icon {
    width: 60px;
    height: 60px;
    margin: 0 auto 16px;
    border-radius: 20px;
    background: linear-gradient(135deg, #10b981 0%, #059669 100%);
    border: 1px solid rgba(255, 255, 255, 0.24);
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow:
      0 10px 26px @verified-glow,
      inset 0 1px 0 rgba(255, 255, 255, 0.3);
    animation: empty-emblem-breathe 3.6s ease-in-out infinite;
  }

  h2 {
    margin: 0 0 8px;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: @text-primary;
  }

  p {
    margin: 0;
    font-size: 13px;
    line-height: 1.65;
  }
}

.empty-protocol-tag {
  margin-top: 18px;
  padding-top: 13px;
  border-top: 1px solid @border-subtle;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: @text-muted;
}

@keyframes empty-card-enter {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.empty-actions {
  margin-top: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
}

.empty-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    transform @dur-fast @ease-spring,
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    box-shadow @dur-fast ease;

  &:active {
    transform: scale(0.97);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.primary {
    border: none;
    background: linear-gradient(135deg, #2b82e6 0%, #1d6fd1 100%);
    color: #ffffff;
    box-shadow: 0 4px 12px rgba(43, 130, 230, 0.24);

    &:hover {
      box-shadow: 0 6px 16px rgba(43, 130, 230, 0.34);
    }
  }

  &.secondary {
    border: 1px solid @border-color;
    background-color: @bg-subtle;
    color: @text-primary;

    &:hover {
      background-color: @bg-hover;
      border-color: @glass-border;
    }
  }
}

@keyframes empty-emblem-breathe {
  0%,
  100% {
    box-shadow:
      0 10px 26px @verified-glow,
      inset 0 1px 0 rgba(255, 255, 255, 0.3);
  }
  50% {
    box-shadow:
      0 12px 32px @verified-glow,
      0 0 0 6px @verified-bg,
      inset 0 1px 0 rgba(255, 255, 255, 0.3);
  }
}

.bar-slide-enter-active,
.bar-slide-leave-active {
  transition:
    max-height @dur-base @ease-out-expo,
    opacity @dur-base ease,
    transform @dur-base @ease-out-expo,
    padding @dur-base @ease-out-expo;
  overflow: hidden;
  max-height: 76px;
}

.bar-slide-enter-from,
.bar-slide-leave-to {
  max-height: 0;
  opacity: 0;
  transform: translateY(-6px);
  padding-top: 0;
  padding-bottom: 0;
}

.overlay-fade-enter-active {
  transition: opacity @dur-base @ease-out-expo;
}

.overlay-fade-leave-active {
  transition: opacity @dur-fast ease;
}

.overlay-fade-enter-from,
.overlay-fade-leave-to {
  opacity: 0;
}

.ws-slide-enter-active,
.ws-slide-leave-active {
  transition: max-height 0.22s ease, opacity 0.22s ease, padding 0.22s ease;
  overflow: hidden;
  max-height: 40px;
}

.ws-slide-enter-from,
.ws-slide-leave-to {
  max-height: 0;
  opacity: 0;
  padding-top: 0;
  padding-bottom: 0;
}

.ws-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  background-color: @burn-bg;
  color: @burn-color;
  font-size: 12px;
  font-weight: 500;
  text-align: center;
  padding: 5px 12px;
  border-bottom: 1px solid rgba(245, 158, 11, 0.22);
}

.ws-pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: currentColor;
  flex-shrink: 0;
  animation: ws-dot-pulse 1.4s ease-in-out infinite;
}

@keyframes ws-dot-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.78);
  }
}

.blocked-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 16px;
  background-color: @danger-soft;
  color: @danger-color;
  font-size: 12.5px;
  font-weight: 600;
  border-bottom: 1px solid rgba(239, 68, 68, 0.18);
}

.chat-canvas-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.pinned-float-enter-active {
  transition:
    opacity 180ms @ease-out-expo,
    transform 180ms @ease-out-expo;
}

.pinned-float-leave-active {
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.pinned-float-enter-from,
.pinned-float-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.985);
}

.pinned-message-bar {
  position: absolute;
  top: 8px;
  left: 0;
  right: 0;
  z-index: 16;
  margin: 0 auto;
  width: calc(100% - 48px);
  max-width: 820px;
  padding: 7px 10px 7px 12px;
  border-radius: 14px;
  background: @glass-bg;
  backdrop-filter: blur(20px) saturate(175%);
  -webkit-backdrop-filter: blur(20px) saturate(175%);
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow, @top-highlight;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    background-color: @bg-elevated;
    transform: translateY(-0.5px);
  }

  &:active {
    transform: scale(0.996);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.pinned-bar-inner {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
}

@media (max-width: 767px) {
  .pinned-message-bar {
    top: 6px;
    width: calc(100% - 24px);
    padding: 6px 8px 6px 10px;
  }
}

.pinned-accent-bar {
  width: 3px;
  height: 28px;
  border-radius: 999px;
  background-color: @accent-color;
  flex-shrink: 0;
}

.pinned-bar-icon {
  color: @accent-color;
  flex-shrink: 0;
}

.pinned-bar-copy {
  flex: 1;
  min-width: 0;
}

.pinned-bar-label {
  font-size: 11px;
  font-weight: 700;
  color: @accent-color;
  line-height: 1.2;
}

.pinned-bar-preview {
  margin-top: 2px;
  font-size: 12.5px;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinned-unpin-btn {
  position: relative;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: @text-muted;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color @dur-fast ease, color @dur-fast ease;

  &:hover {
    background-color: @bg-subtle;
    color: @text-primary;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

@media (pointer: coarse) {
  .pinned-unpin-btn::after {
    content: '';
    position: absolute;
    inset: -8px;
  }
}

.drop-overlay {
  position: absolute;
  inset: 10px;
  z-index: 50;
  border-radius: @radius-xl;
  background-color: rgba(43, 130, 230, 0.1);
  backdrop-filter: blur(10px) saturate(150%);
  -webkit-backdrop-filter: blur(10px) saturate(150%);
  border: 2px dashed @accent-color;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  animation: drop-border-pulse 1.5s ease-in-out infinite;
}

.drop-overlay-card {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 12px 20px;
  border-radius: 999px;
  background: @glass-bg;
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow;
  font-size: 14.5px;
  font-weight: 600;
  color: @accent-color;
}

@keyframes drop-border-pulse {
  0%,
  100% {
    border-color: @accent-color;
  }
  50% {
    border-color: @accent-hover;
  }
}
</style>
