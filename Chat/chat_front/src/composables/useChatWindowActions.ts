import { computed, nextTick, reactive, ref, watch, type Ref } from 'vue';
import type { Store } from 'vuex';
import { ElMessage, ElMessageBox } from 'element-plus';
import { isImageMime, isVideoMime, MAX_MEDIA_FILE_BYTES } from '@/crypto/mediaCrypto';
import { useVoiceRecorder, type VoiceRecordingResult } from '@/composables/useVoiceRecorder';
import { extractApiErrorMessage } from '@/api/http';
import type { ContactItem, LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';

const TYPING_THROTTLE_MS = 3000;

export interface ChatWindowListBridge {
  scrollToBottom(smooth?: boolean): void;
  scrollToMessage(id: string): boolean;
  hasMessageEl(id: string): boolean;
  preserveScrollAround(task: () => Promise<void>): Promise<void>;
  closeContextMenu(): void;
  isContextMenuOpen(): boolean;
  isNearBottom(): boolean;
  notifyNewMessagesWhileScrolledUp(delta: number): void;
  resetScrollFab(): void;
}

export interface ChatWindowHeaderBridge {
  focusSearchInput(): void;
}

export interface ChatWindowComposerBridge {
  focusTextarea(): void;
  clearTextarea?(): void;
}

export function useChatWindowActions(params: {
  conversation: Ref<LocalConversation | null>;
  messages: Ref<LocalMessage[]>;
  hasMoreHistory: Ref<boolean>;
  pendingJumpMsgId: Ref<string | null>;
  blocked: Ref<boolean>;
  store: Store<unknown>;
  t: (key: string, args?: Record<string, unknown>) => string;
  headerRef: Ref<ChatWindowHeaderBridge | null>;
  listRef: Ref<ChatWindowListBridge | null>;
  composerRef: Ref<ChatWindowComposerBridge | null>;
}) {
  const { conversation, messages, hasMoreHistory, pendingJumpMsgId, blocked, store, t, headerRef, listRef, composerRef } = params;

  const draftText = ref('');
  const replyTarget = ref<LocalMessage | null>(null);
  const editingTarget = ref<LocalMessage | null>(null);
  const forwardTargets = ref<LocalMessage[]>([]);
  const forwardDialogVisible = ref(false);
  const forwardingBusy = ref(false);
  const safetyDrawerVisible = ref(false);
  const cryptoProofVisible = ref(false);
  const cryptoProofTarget = ref<LocalMessage | null>(null);
  const highlightedMsgId = ref<string | null>(null);
  const loadingOlder = ref(false);

  const selectionMode = ref(false);
  const selectedIds = ref<Set<string>>(new Set());

  const inChatSearchOpen = ref(false);
  const inChatSearchQuery = ref('');
  const inChatMatches = ref<LocalMessage[]>([]);
  const inChatMatchIndex = ref(0);

  const pendingFile = ref<File | null>(null);
  const pendingCaption = ref('');
  const pendingViewOnce = ref(false);
  const pendingCompress = ref(true);
  const uploadingMedia = ref(false);
  const uploadProgress = ref(0);
  const isDragActive = ref(false);
  const uploadingVoice = ref(false);

  const lightbox = reactive<{ visible: boolean; url: string; fileName: string; viewOnce: boolean; message: LocalMessage | null }>({
    visible: false,
    url: '',
    fileName: '',
    viewOnce: false,
    message: null
  });

  let lastTypingSentAt = 0;
  let typingStopTimer: ReturnType<typeof setTimeout> | null = null;
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;
  let inChatSearchTimer: ReturnType<typeof setTimeout> | null = null;
  let isSendingText = false;

  const isPendingImage = computed(() => Boolean(pendingFile.value && isImageMime(pendingFile.value.type)));
  const isPendingVideo = computed(() =>
    Boolean(
      pendingFile.value &&
        !isPendingImage.value &&
        isVideoMime(pendingFile.value.type, pendingFile.value.name)
    )
  );

  async function sendRecordedVoice(result: VoiceRecordingResult): Promise<void> {
    if (!conversation.value || uploadingVoice.value) return;
    uploadingVoice.value = true;
    try {
      await store.dispatch('sendVoiceMessage', {
        peerId: conversation.value.peerId,
        blob: result.blob,
        mime: result.mime,
        durationSec: result.durationSec,
        replyToId: replyTarget.value?.id ?? null
      });
      replyTarget.value = null;
      listRef.value?.scrollToBottom();
    } catch (err) {
      ElMessage.error(extractApiErrorMessage(err, t('chat.uploadFailed')));
    } finally {
      uploadingVoice.value = false;
    }
  }

  const { isRecording, durationSec: voiceDurationSec, startRecording, stopRecording, cancelRecording } =
    useVoiceRecorder((result, reason) => {
      if (reason === 'too_short') {
        ElMessage.warning(t('chat.voiceTooShort'));
        return;
      }
      if (result) {
        ElMessage.info(t('chat.voiceMaxReached'));
        void sendRecordedVoice(result);
      }
    });

  function highlightMessage(id: string): void {
    highlightedMsgId.value = id;
    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      highlightedMsgId.value = null;
    }, 1800);
  }

  async function handleJumpToMessage(targetId: string, silentIfMissing = false): Promise<void> {
    if (!conversation.value) return;
    if (!listRef.value?.hasMessageEl(targetId)) {
      const found = (await store.dispatch('ensureMessageLoaded', {
        peerId: conversation.value.peerId,
        targetMsgId: targetId
      })) as boolean;
      if (!found) {
        if (!silentIfMissing) ElMessage.info(t('chat.origMsgNotFound'));
        return;
      }
      await nextTick();
    }
    if (listRef.value?.scrollToMessage(targetId)) {
      highlightMessage(targetId);
    } else if (!silentIfMissing) {
      ElMessage.info(t('chat.origMsgNotFound'));
    }
  }

  async function handleLoadOlder(): Promise<void> {
    if (!conversation.value || loadingOlder.value || !hasMoreHistory.value) return;
    loadingOlder.value = true;
    const peerId = conversation.value.peerId;
    try {
      await listRef.value?.preserveScrollAround(async () => {
        await store.dispatch('loadOlderMessages', peerId);
      });
    } finally {
      loadingOlder.value = false;
    }
  }

  function handleComposerFocus(): void {
    if (window.innerWidth <= 767) setTimeout(() => listRef.value?.scrollToBottom(), 180);
  }

  function handleDraftInput(): void {
    if (!conversation.value || editingTarget.value) return;
    const now = Date.now();
    if (now - lastTypingSentAt >= TYPING_THROTTLE_MS) {
      lastTypingSentAt = now;
      void store.dispatch('sendTypingSignal', { peerId: conversation.value.peerId, isTyping: true });
    }
    if (typingStopTimer) clearTimeout(typingStopTimer);
    const peerId = conversation.value.peerId;
    typingStopTimer = setTimeout(() => {
      void store.dispatch('sendTypingSignal', { peerId, isTyping: false });
    }, TYPING_THROTTLE_MS);
  }

  function stageAttachmentFile(file: File): void {
    if (file.size <= 0) {
      ElMessage.warning(t('chat.emptyFileWarn'));
      return;
    }
    if (file.size > MAX_MEDIA_FILE_BYTES - 64) {
      ElMessage.warning(t('chat.fileTooLargeWarn'));
      return;
    }
    pendingFile.value = file;
    pendingCaption.value = '';
    pendingViewOnce.value = false;
    pendingCompress.value = true;
  }

  function clearPendingFile(): void {
    pendingFile.value = null;
    pendingCaption.value = '';
    pendingViewOnce.value = false;
    uploadProgress.value = 0;
  }

  async function handleSendMedia(): Promise<void> {
    if (!conversation.value || !pendingFile.value || uploadingMedia.value) return;
    uploadingMedia.value = true;
    uploadProgress.value = 0;
    try {
      await store.dispatch('sendMediaMessage', {
        peerId: conversation.value.peerId,
        file: pendingFile.value,
        caption: isPendingImage.value || isPendingVideo.value ? pendingCaption.value : '',
        viewOnce: isPendingImage.value && pendingViewOnce.value,
        compressImage: isPendingImage.value && pendingCompress.value,
        replyToId: replyTarget.value?.id ?? null,
        onProgress: (pct: number) => {
          uploadProgress.value = pct;
        }
      });
      replyTarget.value = null;
      clearPendingFile();
      listRef.value?.scrollToBottom();
    } catch (err) {
      ElMessage.error(extractApiErrorMessage(err, t('chat.uploadFailed')));
    } finally {
      uploadingMedia.value = false;
    }
  }

  async function handleStartVoice(): Promise<void> {
    if (!conversation.value || uploadingVoice.value) return;
    const errCode = await startRecording();
    if (errCode === 'unsupported') ElMessage.warning(t('chat.voiceUnsupported'));
    else if (errCode === 'permission_denied') ElMessage.warning(t('chat.voicePermissionDenied'));
    else if (errCode === 'failed') ElMessage.error(t('common.operationFailed'));
  }

  async function handleFinishVoice(): Promise<void> {
    const result = await stopRecording();
    if (!result) {
      ElMessage.warning(t('chat.voiceTooShort'));
      return;
    }
    await sendRecordedVoice(result);
  }

  function handleOpenLightbox(p: { url: string; fileName: string; viewOnce: boolean; message: LocalMessage }): void {
    lightbox.visible = true;
    lightbox.url = p.url;
    lightbox.fileName = p.fileName;
    lightbox.viewOnce = p.viewOnce;
    lightbox.message = p.message;
  }

  async function handleCloseLightbox(): Promise<void> {
    const { viewOnce, url, message } = lightbox;
    lightbox.visible = false;
    lightbox.url = '';
    lightbox.fileName = '';
    lightbox.viewOnce = false;
    lightbox.message = null;
    if (viewOnce) {
      if (url) URL.revokeObjectURL(url);
      if (message) await store.dispatch('consumeViewOnceMessage', message);
    }
  }

  function startReply(msg: LocalMessage): void {
    editingTarget.value = null;
    replyTarget.value = msg;
    composerRef.value?.focusTextarea();
  }

  function startEdit(msg: LocalMessage): void {
    replyTarget.value = null;
    editingTarget.value = msg;
    draftText.value = msg.plaintextPayload.text;
    composerRef.value?.focusTextarea();
  }

  function cancelEdit(): void {
    editingTarget.value = null;
    draftText.value = conversation.value?.draftText ?? '';
  }

  async function handleSend(): Promise<void> {
    if (!conversation.value || isSendingText) return;
    const trimmed = draftText.value.trim();

    if (editingTarget.value) {
      if (!trimmed) {
        ElMessage.warning(t('chat.editEmptyWarn'));
        return;
      }
      const target = editingTarget.value;
      editingTarget.value = null;
      draftText.value = '';
      composerRef.value?.clearTextarea?.();
      isSendingText = true;
      try {
        const updated = await store.dispatch('editTextMessage', { message: target, newText: trimmed });
        if (updated) ElMessage.success(t('chat.editSuccess'));
      } finally {
        isSendingText = false;
      }
      return;
    }

    if (!trimmed) return;
    const text = draftText.value;
    const replyToId = replyTarget.value?.id ?? null;
    const peerId = conversation.value.peerId;
    draftText.value = '';
    composerRef.value?.clearTextarea?.();
    replyTarget.value = null;
    void store.dispatch('saveConversationDraft', { peerId, draftText: '' });

    if (typingStopTimer) {
      clearTimeout(typingStopTimer);
      typingStopTimer = null;
    }
    void store.dispatch('sendTypingSignal', { peerId, isTyping: false });
    isSendingText = true;
    try {
      await store.dispatch('sendTextMessage', { peerId, text, replyToId });
      listRef.value?.scrollToBottom();
    } finally {
      isSendingText = false;
    }
  }

  async function copyMessage(msg: LocalMessage): Promise<void> {
    try {
      await navigator.clipboard.writeText(msg.plaintextPayload.text);
      ElMessage.success(t('common.copied'));
    } catch {
      ElMessage.warning(t('common.clipboardDenied'));
    }
  }

  function openSingleForward(msg: LocalMessage): void {
    if (msg.isViewOnce) {
      ElMessage.warning(t('chat.forwardNoValidMsg'));
      return;
    }
    forwardTargets.value = [msg];
    forwardDialogVisible.value = true;
  }

  function openBatchForward(): void {
    const chosen = messages.value.filter((m) => selectedIds.value.has(m.id));
    const valid = chosen.filter((m) => !m.isViewOnce && m.status !== 'revoked' && m.contentType !== 'system');
    if (valid.length === 0) {
      ElMessage.warning(t('chat.forwardNoValidMsg'));
      return;
    }
    forwardTargets.value = chosen;
    forwardDialogVisible.value = true;
  }

  async function handleForwardToContact(contact: ContactItem): Promise<void> {
    const targets = [...forwardTargets.value];
    forwardDialogVisible.value = false;
    forwardTargets.value = [];
    if (targets.length === 0) return;

    forwardingBusy.value = true;
    try {
      const res = (await store.dispatch('forwardMessagesToContact', {
        messages: targets,
        targetPeerId: contact.peer_id
      })) as { forwardedCount: number; skippedViewOnceCount: number };

      if (res.skippedViewOnceCount > 0) {
        ElMessage.warning(t('chat.forwardViewOnceSkipped', { count: res.skippedViewOnceCount }));
      }
      if (res.forwardedCount > 0) {
        const remarkGetter = store.getters.peerRemark as
          | ((id: number) => string)
          | undefined;
        const targetName =
          (typeof remarkGetter === 'function' ? remarkGetter(contact.peer_id) : '') ||
          contact.nickname ||
          contact.username;
        ElMessage.success(
          res.forwardedCount === 1
            ? t('chat.forwardedTo', { name: targetName })
            : t('chat.forwardedBatchSuccess', { count: res.forwardedCount, name: targetName })
        );
      }
      if (selectionMode.value) exitSelectionMode();
    } catch (err) {
      ElMessage.error(extractApiErrorMessage(err, t('chat.forwardFailed')));
    } finally {
      forwardingBusy.value = false;
    }
  }

  async function handleRevoke(msg: LocalMessage): Promise<void> {
    try {
      await ElMessageBox.confirm(t('chat.revokeConfirmBody'), t('chat.revokeConfirmTitle'), {
        confirmButtonText: t('chat.revoke'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      });
      await store.dispatch('revokeMessage', msg);
      ElMessage.success(t('chat.revokeSuccess'));
    } catch {
      // user cancelled
    }
  }

  async function handleLocalDelete(msg: LocalMessage): Promise<void> {
    await store.dispatch('deleteLocalMessage', msg);
    ElMessage.success(t('chat.deleteMsgSuccess'));
  }

  function enterSelectionMode(initialId: string): void {
    selectionMode.value = true;
    selectedIds.value = new Set([initialId]);
  }

  function toggleSelection(msgId: string): void {
    const next = new Set(selectedIds.value);
    if (next.has(msgId)) next.delete(msgId);
    else next.add(msgId);
    selectedIds.value = next;
  }

  function exitSelectionMode(): void {
    selectionMode.value = false;
    selectedIds.value = new Set();
  }

  async function handleBatchDelete(): Promise<void> {
    if (!conversation.value || selectedIds.value.size === 0) return;
    const ids = Array.from(selectedIds.value);
    try {
      await ElMessageBox.confirm(
        t('chat.batchDeleteConfirmBody', { count: ids.length }),
        t('chat.batchDeleteConfirmTitle'),
        { confirmButtonText: t('common.delete'), cancelButtonText: t('common.cancel'), type: 'warning' }
      );
      await store.dispatch('deleteLocalMessagesBatch', { peerId: conversation.value.peerId, messageIds: ids });
      ElMessage.success(t('chat.batchDeleteSuccess', { count: ids.length }));
      exitSelectionMode();
    } catch {
      // user cancelled
    }
  }

  function openInChatSearch(): void {
    if (!conversation.value) return;
    inChatSearchOpen.value = true;
    void nextTick(() => headerRef.value?.focusSearchInput());
  }

  function closeInChatSearch(): void {
    inChatSearchOpen.value = false;
    inChatSearchQuery.value = '';
    inChatMatches.value = [];
    inChatMatchIndex.value = 0;
  }

  function stepInChatMatch(delta: number): void {
    const total = inChatMatches.value.length;
    if (total === 0) return;
    inChatMatchIndex.value = (inChatMatchIndex.value + delta + total) % total;
    void handleJumpToMessage(inChatMatches.value[inChatMatchIndex.value].id, true);
  }

  async function handleClearConversationHistory(): Promise<void> {
    if (!conversation.value) return;
    const displayName =
      conversation.value.remark ||
      conversation.value.peerNickname ||
      conversation.value.peerUsername;
    try {
      await ElMessageBox.confirm(
        t('chat.clearHistoryConfirmBody', { name: displayName }),
        t('chat.clearHistoryConfirmTitle'),
        {
          confirmButtonText: t('common.confirm'),
          cancelButtonText: t('common.cancel'),
          type: 'warning'
        }
      );
    } catch {
      return;
    }
    exitSelectionMode();
    await store.dispatch('clearConversationMessages', conversation.value.peerId);
    ElMessage.success(t('chat.clearHistorySuccess'));
  }

  async function handleMoreCommand(command: string): Promise<void> {
    if (!conversation.value) return;
    if (command === 'search') openInChatSearch();
    else if (command === 'pin') await store.dispatch('togglePinConversation', conversation.value.peerId);
    else if (command === 'mute') await store.dispatch('toggleMuteConversation', conversation.value.peerId);
    else if (command === 'safety') safetyDrawerVisible.value = true;
    else if (command === 'clear_history') await handleClearConversationHistory();
    else if (command === 'block') {
      try {
        const next = !blocked.value;
        await store.dispatch('setContactBlocked', { peerId: conversation.value.peerId, blocked: next });
        ElMessage.success(next ? t('sidebar.blockedSuccess') : t('sidebar.unblockedSuccess'));
      } catch (err) {
        ElMessage.error(extractApiErrorMessage(err, t('common.operationFailed')));
      }
    }
  }

  function handleEditLastOwnMessage(): void {
    const lastOwn = [...messages.value]
      .reverse()
      .find(
        (m) =>
          m.direction === 'out' &&
          m.contentType === 'text' &&
          m.status !== 'revoked' &&
          !m.isViewOnce
      );
    if (lastOwn) {
      startEdit(lastOwn);
    }
  }

  async function handleTogglePinMessage(msg: LocalMessage): Promise<void> {
    if (!conversation.value) return;
    const isUnpin = conversation.value.pinnedMessageId === msg.id;
    const ok = (await store.dispatch('setConversationPinnedMessage', {
      peerId: conversation.value.peerId,
      message: isUnpin ? null : msg
    })) as boolean;
    if (ok) {
      ElMessage.success(isUnpin ? t('chat.unpinUpdated') : t('chat.pinUpdated'));
    }
  }

  async function handleUnpinMessage(): Promise<void> {
    if (!conversation.value || !conversation.value.pinnedMessageId) return;
    const ok = (await store.dispatch('setConversationPinnedMessage', {
      peerId: conversation.value.peerId,
      message: null
    })) as boolean;
    if (ok) {
      ElMessage.success(t('chat.unpinUpdated'));
    }
  }

  function handleGlobalShortcut(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (listRef.value?.isContextMenuOpen()) {
        event.preventDefault();
        listRef.value.closeContextMenu();
        return;
      }
      if (lightbox.visible) {
        event.preventDefault();
        void handleCloseLightbox();
        return;
      }
      if (cryptoProofVisible.value) {
        event.preventDefault();
        cryptoProofVisible.value = false;
        return;
      }
      if (forwardDialogVisible.value) {
        event.preventDefault();
        forwardDialogVisible.value = false;
        return;
      }
      if (safetyDrawerVisible.value) {
        event.preventDefault();
        safetyDrawerVisible.value = false;
        return;
      }
      if (inChatSearchOpen.value) {
        event.preventDefault();
        closeInChatSearch();
        return;
      }
      if (selectionMode.value) {
        event.preventDefault();
        exitSelectionMode();
        return;
      }
      if (pendingFile.value && !uploadingMedia.value) {
        event.preventDefault();
        clearPendingFile();
        return;
      }
      if (editingTarget.value) {
        event.preventDefault();
        cancelEdit();
        return;
      }
      if (replyTarget.value) {
        event.preventDefault();
        replyTarget.value = null;
        return;
      }
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && conversation.value) {
      event.preventDefault();
      if (inChatSearchOpen.value) closeInChatSearch();
      else openInChatSearch();
    }
  }

  watch(inChatSearchQuery, (val) => {
    if (inChatSearchTimer) clearTimeout(inChatSearchTimer);
    const trimmed = val.trim();
    if (!trimmed || !conversation.value) {
      inChatMatches.value = [];
      inChatMatchIndex.value = 0;
      return;
    }
    const peerId = conversation.value.peerId;
    inChatSearchTimer = setTimeout(() => {
      void (async () => {
        const results = (await store.dispatch('searchLocalMessages', { query: trimmed, peerId, limit: 50 })) as LocalMessage[];
        if (inChatSearchQuery.value.trim() === trimmed) {
          inChatMatches.value = results;
          inChatMatchIndex.value = 0;
          if (results.length > 0) void handleJumpToMessage(results[0].id, true);
        }
      })();
    }, 180);
  });

  watch(
    () => conversation.value?.peerId,
    (newPeerId, oldPeerId) => {
      if (oldPeerId !== undefined && oldPeerId !== null && !editingTarget.value) {
        void store.dispatch('saveConversationDraft', { peerId: oldPeerId, draftText: draftText.value });
      }
      clearPendingFile();
      replyTarget.value = null;
      editingTarget.value = null;
      exitSelectionMode();
      closeInChatSearch();
      listRef.value?.closeContextMenu();
      if (isRecording.value) cancelRecording();

      draftText.value = newPeerId ? (conversation.value?.draftText ?? '') : '';
      listRef.value?.resetScrollFab();
      if (!pendingJumpMsgId.value) listRef.value?.scrollToBottom();
    },
    { immediate: true }
  );

  watch(
    () => messages.value.length,
    (newLen, oldLen) => {
      if (pendingJumpMsgId.value) {
        const targetId = pendingJumpMsgId.value;
        void nextTick(() => {
          if (listRef.value?.hasMessageEl(targetId)) {
            listRef.value.scrollToMessage(targetId);
            highlightMessage(targetId);
            store.commit('SET_JUMP_TO_MESSAGE_ID', null);
          }
        });
        return;
      }
      if (!loadingOlder.value && newLen > (oldLen ?? 0)) {
        const latest = messages.value[messages.value.length - 1];
        const isOutgoing = latest?.direction === 'out';
        if (isOutgoing || listRef.value?.isNearBottom()) {
          listRef.value?.scrollToBottom();
        } else {
          listRef.value?.notifyNewMessagesWhileScrolledUp(newLen - (oldLen ?? 0));
        }
      }
    }
  );

  watch(
    pendingJumpMsgId,
    (targetId) => {
      if (!targetId) return;
      void handleJumpToMessage(targetId, true).then(() => {
        store.commit('SET_JUMP_TO_MESSAGE_ID', null);
      });
    },
    { immediate: true }
  );

  function cleanup(): void {
    if (conversation.value && !editingTarget.value) {
      void store.dispatch('saveConversationDraft', { peerId: conversation.value.peerId, draftText: draftText.value });
    }
    if (typingStopTimer) clearTimeout(typingStopTimer);
    if (highlightTimer) clearTimeout(highlightTimer);
    if (inChatSearchTimer) clearTimeout(inChatSearchTimer);
  }

  function openCryptoProof(msg: LocalMessage): void {
    cryptoProofTarget.value = msg;
    cryptoProofVisible.value = true;
  }

  function openSafetyDrawer(): void {
    safetyDrawerVisible.value = true;
  }

  return {
    draftText,
    replyTarget,
    editingTarget,
    forwardDialogVisible,
    forwardingBusy,
    safetyDrawerVisible,
    cryptoProofVisible,
    cryptoProofTarget,
    highlightedMsgId,
    loadingOlder,
    selectionMode,
    selectedIds,
    inChatSearchOpen,
    inChatSearchQuery,
    inChatMatches,
    inChatMatchIndex,
    pendingFile,
    isPendingImage,
    isPendingVideo,
    pendingCaption,
    pendingViewOnce,
    pendingCompress,
    uploadingMedia,
    uploadProgress,
    isDragActive,
    uploadingVoice,
    isRecording,
    voiceDurationSec,
    lightbox,
    handleJumpToMessage,
    handleLoadOlder,
    handleComposerFocus,
    handleDraftInput,
    stageAttachmentFile,
    clearPendingFile,
    handleSendMedia,
    handleStartVoice,
    cancelRecording,
    handleFinishVoice,
    handleOpenLightbox,
    handleCloseLightbox,
    startReply,
    startEdit,
    cancelEdit,
    handleSend,
    copyMessage,
    openSingleForward,
    openBatchForward,
    handleForwardToContact,
    handleRevoke,
    handleLocalDelete,
    enterSelectionMode,
    toggleSelection,
    exitSelectionMode,
    handleBatchDelete,
    closeInChatSearch,
    stepInChatMatch,
    handleMoreCommand,
    handleTogglePinMessage,
    handleUnpinMessage,
    handleEditLastOwnMessage,
    handleGlobalShortcut,
    openCryptoProof,
    openSafetyDrawer,
    cleanup
  };
}
