<template>
  <div class="message-list-shell" :class="{ 'has-pinned-bar': hasPinnedBar }">
    <div
      ref="listRef"
      class="message-list"
      @scroll="handleScroll"
      @click="closeContextMenu"
    >
      <div
        :key="conversation.peerId"
        class="message-stream"
        data-testid="message-reading-column"
      >
        <!-- 顶部历史分页加载器 / 新会话加密契约卡 -->
        <div v-if="hasMoreHistory" class="history-loader">
          <button
            type="button"
            class="load-older-btn"
            :disabled="loadingOlder"
            @click="$emit('load-older')"
          >
            {{ loadingOlder ? t('chat.loadingOlder') : t('chat.loadOlder') }}
          </button>
        </div>

        <div v-else-if="isSavedMessages" class="contract-card saved-contract-card" data-testid="saved-contract-card">
          <div class="contract-icon saved-contract-icon">
            <ChatIcon name="bookmark" :size="20" :stroke-width="1.9" />
          </div>
          <div class="contract-title">{{ t('savedMessages.contractTitle') }}</div>
          <p class="contract-desc">{{ t('savedMessages.contractDesc') }}</p>
        </div>

        <div v-else class="contract-card" data-testid="e2ee-contract-card">
          <div class="contract-icon">
            <ChatIcon name="shield-e2ee" :size="20" :stroke-width="1.9" />
          </div>
          <div class="contract-title">{{ t('chat.contractCardTitle') }}</div>
          <p class="contract-desc">{{ t('chat.contractCardDesc') }}</p>
          <button type="button" class="contract-action-btn" @click.stop="$emit('open-safety')">
            {{ t('chat.contractCardAction') }}
          </button>
        </div>

        <div v-if="messages.length === 0" class="empty-messages">
          {{
            isSavedMessages
              ? t('savedMessages.emptyHint')
              : t('chat.startConversation', {
                name: conversation.remark || conversation.peerNickname || conversation.peerUsername
              })
          }}
        </div>

        <template v-else>
          <template v-for="(msg, index) in messages" :key="msg.id">
            <div v-if="shouldShowDateDivider(index)" class="date-divider">
              <span class="date-pill">{{ formatDateDivider(msg.createdAt) }}</span>
            </div>

            <div
              v-if="firstUnreadMsgId && msg.id === firstUnreadMsgId"
              class="unread-divider"
              data-testid="unread-divider"
            >
              <span class="unread-divider-line" />
              <span class="unread-divider-pill">{{ t('stageB.unreadDivider') }}</span>
              <span class="unread-divider-line" />
            </div>

            <div
              :ref="(el) => setMessageEl(msg.id, el as HTMLElement | null)"
              class="msg-row"
              :class="[
                msg.direction === 'out' ? 'is-out' : 'is-in',
                {
                  'is-first-row': index === 0,
                  'is-group-first': groupMetaList[index]?.isFirstInGroup,
                  'is-group-last': groupMetaList[index]?.isLastInGroup,
                  'is-grouped-prev': groupMetaList[index]?.isGroupedWithPrev,
                  'is-grouped-next': groupMetaList[index]?.isGroupedWithNext,
                  'is-quiet-meta':
                    Boolean(groupMetaList[index]?.isGroupedWithNext) &&
                    isInlineTextFlow(msg) &&
                    !hasPersistentMeta(msg),
                  'is-highlighted': highlightedMsgId === msg.id,
                  'is-fresh-arrive': freshMessageIds.has(msg.id),
                  'is-selectable': selectionMode && isSelectableMessage(msg),
                  'is-selected': selectionMode && selectedIds.has(msg.id),
                  'is-burning-out': burningOutIds.has(msg.id)
                }
              ]"
              @click="handleRowClick(msg)"
            >
              <!-- 系统提示 / 已撤回居中行 -->
              <div v-if="msg.contentType === 'system'" class="system-warning-pill">
                {{ msg.plaintextPayload.text }}
              </div>

              <div v-else-if="msg.status === 'revoked'" class="revoked-pill">
                {{ msg.direction === 'out' ? t('chat.revokedSelf') : t('chat.revokedPeer') }}
              </div>

              <!-- 常规消息行：统一最左侧勾选槽 + 右侧气泡容器（零塌缩、零跳动） -->
              <template v-else>
                <div class="select-slot" :class="{ open: selectionMode }">
                  <button
                    v-if="selectionMode"
                    type="button"
                    class="select-circle"
                    :class="{ checked: selectedIds.has(msg.id) }"
                    :aria-label="t('chat.selectMessages')"
                    @click.stop="$emit('toggle-select', msg.id)"
                  >
                    <ChatIcon v-if="selectedIds.has(msg.id)" name="check" :size="13" :stroke-width="2.5" />
                  </button>
                </div>

                <div class="msg-body-col">
                  <div
                    class="bubble-wrap"
                    data-testid="msg-bubble-wrap"
                    :class="[
                      bubbleMotionClass(msg.id),
                      {
                        'is-swiping': swipeState.msgId === msg.id && swipeState.offsetPx !== 0,
                        'is-reply-pop': replyPopIds.has(msg.id)
                      }
                    ]"
                    :style="bubbleSwipeStyle(msg.id)"
                    @dblclick="handleBubbleDblClick($event, msg)"
                    @contextmenu.prevent="openContextMenuAt($event.clientX, $event.clientY, msg)"
                    @touchstart="handleTouchStart($event, msg)"
                    @touchmove="handleTouchMove"
                    @touchend="handleTouchEnd(msg)"
                    @touchcancel="handleTouchCancel"
                  >
                    <span
                      v-if="swipeState.msgId === msg.id && swipeState.offsetPx < -6"
                      class="swipe-reply-badge"
                      :class="{ armed: swipeState.armed }"
                      data-testid="swipe-reply-badge"
                      aria-hidden="true"
                    >
                      <ChatIcon name="reply" :size="14" />
                    </span>

                    <!-- 零占位顶部悬浮操作胶囊（仅 3 枚高频 Emoji + 回复 + 更多 ⋯） -->
                    <div v-if="!selectionMode" class="hover-actions" data-testid="floating-hover-bar">
                      <button
                        v-for="emoji in FLOATING_QUICK_EMOJIS"
                        :key="emoji"
                        type="button"
                        class="float-emoji-btn"
                        :aria-label="t('chat.reactWithEmoji', { emoji })"
                        @click.stop="$emit('toggle-reaction', { message: msg, emoji })"
                      >
                        {{ emoji }}
                      </button>
                      <span class="float-sep" />
                      <button
                        type="button"
                        class="float-icon-btn"
                        :title="t('chat.reply')"
                        :aria-label="t('chat.reply')"
                        @click.stop="$emit('reply', msg)"
                      >
                        <ChatIcon name="reply" :size="15" />
                      </button>
                      <button
                        type="button"
                        class="float-icon-btn"
                        :title="t('chat.moreMenuBtn')"
                        :aria-label="t('chat.moreMenuBtn')"
                        @click.stop="openMenuFromTrigger($event, msg)"
                      >
                        <ChatIcon name="more-horizontal" :size="15" />
                      </button>
                    </div>

                    <div
                      class="msg-bubble"
                      :class="{
                        'is-inline-meta': isInlineTextFlow(msg),
                        'is-voice-bubble': isCompactVoiceBubble(msg),
                        'is-video-bubble': msg.contentType === 'video',
                        'is-image-bubble': isFramelessImage(msg),
                        'is-image-loaded': isLoadedFramelessImage(msg) || isFramelessVideoPoster(msg),
                        'has-image-caption': hasMediaCaption(msg)
                      }"
                    >
                      <button
                        v-if="msg.replyToId"
                        type="button"
                        class="reply-quote"
                        @click.stop="$emit('jump-to-message', msg.replyToId)"
                      >
                        <span class="quote-author">{{ getQuotedAuthor(msg.replyToId) }}</span>
                        <span class="quote-text">{{ getQuotedSnippet(msg.replyToId) }}</span>
                      </button>

                      <MediaMessageBubble
                        v-if="
                          msg.contentType === 'image' ||
                            msg.contentType === 'video' ||
                            msg.contentType === 'file' ||
                            msg.contentType === 'audio'
                        "
                        :message="msg"
                        @open-lightbox="(p) => $emit('open-lightbox', p)"
                      />
                      <div v-else class="msg-text">
                        <template v-if="animatedFrameMap.has(msg.id)">
                          <span>{{ animatedFrameMap.get(msg.id)?.plainHead }}</span>
                          <span v-if="animatedFrameMap.get(msg.id)?.cipherSpan" class="cipher-wave-chars">{{
                            animatedFrameMap.get(msg.id)?.cipherSpan
                          }}</span>
                          <span>{{ animatedFrameMap.get(msg.id)?.plainTail }}</span>
                        </template>
                        <template v-else>
                          <FormattedMessageText :text="msg.plaintextPayload.text" />
                        </template>
                        <span
                          v-if="isInlineTextFlow(msg)"
                          class="msg-meta-spacer"
                          :style="{ width: inlineMetaSpacerWidth(msg) }"
                          aria-hidden="true"
                        />
                      </div>

                      <div class="msg-meta">
                        <span
                          v-if="msg.burnTtlSeconds > 0"
                          class="burn-pill"
                          :class="{
                            armed: msg.burnAt !== null,
                            urgent: isBurnUrgent(msg)
                          }"
                          :title="msg.burnAt !== null ? t('burn.armedTip') : t('burn.waitingReadTip')"
                        >
                          <ChatIcon name="flame" :size="11" :stroke-width="2" />
                          <span>{{ formatBurnRemaining(msg.burnAt, msg.burnTtlSeconds, burnNowTick) }}</span>
                        </span>
                        <span v-if="msg.editedAt" class="edited-tag">{{ t('chat.editedTag') }}</span>
                        <span class="msg-time">{{ formatMsgTime(msg.createdAt) }}</span>
                        <span
                          v-if="justLockedIds.has(msg.id)"
                          class="lock-flash-icon"
                          aria-hidden="true"
                        >
                          <ChatIcon name="shield-verified" :size="13" />
                        </span>
                        <span
                          v-if="msg.direction === 'out'"
                          class="msg-status"
                          :class="`st-${msg.status}`"
                          :title="statusTooltip(msg.status)"
                          :aria-label="statusTooltip(msg.status)"
                          data-testid="msg-status-indicator"
                        >
                          <button
                            v-if="msg.status === 'failed'"
                            type="button"
                            class="retry-btn"
                            @click.stop="$emit('retry', msg)"
                          >
                            {{ t('chat.statusFailedRetry') }}
                          </button>
                          <ChatIcon
                            v-else-if="msg.status === 'sending' || msg.status === 'queued'"
                            name="clock"
                            :size="13"
                            :stroke-width="1.9"
                          />
                          <ChatIcon
                            v-else-if="msg.status === 'sent'"
                            name="check"
                            :size="14"
                            :stroke-width="2"
                          />
                          <ChatIcon
                            v-else-if="msg.status === 'delivered' || msg.status === 'read'"
                            name="check-double"
                            :size="14"
                            :stroke-width="2"
                          />
                        </span>
                      </div>
                    </div>

                    <!-- 表情回应胶囊 -->
                    <div v-if="reactionEntries(msg).length > 0" class="reaction-bar">
                      <button
                        v-for="[emoji, users] in reactionEntries(msg)"
                        :key="emoji"
                        type="button"
                        class="reaction-pill"
                        :class="{ mine: users.includes(currentUserId) }"
                        :aria-label="`${t('chat.reactWithEmoji', { emoji })} (${users.length})`"
                        @click.stop="$emit('toggle-reaction', { message: msg, emoji })"
                      >
                        <span>{{ emoji }}</span>
                        <span class="reaction-count">{{ users.length }}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </template>
        </template>

        <!-- 对方正在输入三点跳动气泡 -->
        <Transition name="typing-pop">
          <div
            v-if="isPeerTyping && !isSavedMessages"
            class="msg-row is-in typing-indicator-row"
            data-testid="typing-indicator-bubble"
          >
            <div class="msg-bubble typing-bubble" :aria-label="t('chat.typing')">
              <span class="typing-dot" />
              <span class="typing-dot" />
              <span class="typing-dot" />
            </div>
          </div>
        </Transition>
      </div>

      <!-- WhatsApp / Telegram 风格双层悬浮毛玻璃右键菜单（零首帧闪烁 + 智能翻转 + 键盘上下键导航） -->
      <div
        v-if="ctxMenu.visible && ctxMenu.msg"
        ref="ctxMenuRef"
        class="context-menu"
        :class="{ 'is-ready': ctxMenu.ready }"
        role="menu"
        tabindex="-1"
        data-testid="message-context-menu"
        :style="{
          left: `${ctxMenu.x}px`,
          top: `${ctxMenu.y}px`,
          transformOrigin: `${ctxMenu.originY} ${ctxMenu.originX}`
        }"
        @click.stop
        @keydown="onContextMenuKeydown"
      >
        <div class="ctx-reactions-pill">
          <button
            v-for="emoji in PRESET_REACTION_EMOJIS"
            :key="emoji"
            type="button"
            class="ctx-react-btn"
            :aria-label="t('chat.reactWithEmoji', { emoji })"
            @click="runReaction(emoji)"
          >
            {{ emoji }}
          </button>
        </div>

        <div class="ctx-actions-card">
          <button type="button" role="menuitem" class="ctx-item" @click="runCtx('reply')">
            <ChatIcon name="reply" :size="15" />
            <span>{{ t('chat.replyFull') }}</span>
          </button>
          <button v-if="canEditMessage(ctxMenu.msg)" type="button" role="menuitem" class="ctx-item" @click="runCtx('edit')">
            <ChatIcon name="edit-2" :size="15" />
            <span>{{ t('chat.editFull') }}</span>
          </button>
          <button v-if="ctxMenu.msg.contentType === 'text'" type="button" role="menuitem" class="ctx-item" @click="runCtx('copy')">
            <ChatIcon name="copy" :size="15" />
            <span>{{ t('chat.copyFull') }}</span>
          </button>
          <button v-if="canForwardMessage(ctxMenu.msg)" type="button" role="menuitem" class="ctx-item" @click="runCtx('forward')">
            <ChatIcon name="forward" :size="15" />
            <span>{{ t('chat.forwardFull') }}</span>
          </button>
          <button
            v-if="canPinMessage(ctxMenu.msg)"
            type="button"
            role="menuitem"
            class="ctx-item"
            data-testid="ctx-pin-message-btn"
            @click="runCtx('pin')"
          >
            <ChatIcon name="pin" :size="15" />
            <span>
              {{ conversation.pinnedMessageId === ctxMenu.msg.id ? t('chat.unpinMessage') : t('chat.pinMessage') }}
            </span>
          </button>
          <button type="button" role="menuitem" class="ctx-item" @click="runCtx('select')">
            <ChatIcon name="check" :size="15" />
            <span>{{ t('chat.selectMessages') }}</span>
          </button>

          <template v-if="!isSavedMessages">
            <div class="ctx-divider" />

            <button type="button" role="menuitem" class="ctx-item verified-item" @click="runCtx('inspect')">
              <ChatIcon name="shield-verified" :size="15" />
              <span>{{ t('chat.inspectCrypto') }}</span>
            </button>
          </template>

          <div class="ctx-divider" />

          <button
            v-if="ctxMenu.msg.direction === 'out' && !isSavedMessages"
            type="button"
            role="menuitem"
            class="ctx-item danger"
            @click="runCtx('revoke')"
          >
            <ChatIcon name="x" :size="15" />
            <span>{{ t('chat.revokeFull') }}</span>
          </button>
          <button type="button" role="menuitem" class="ctx-item danger" @click="runCtx('delete')">
            <ChatIcon name="trash" :size="15" />
            <span>{{ t('chat.deleteLocalFull') }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 磨砂一键回底悬浮钮（距底 >160px 柔和浮出） -->
    <Transition name="fab-pop">
      <button
        v-if="showScrollFab"
        type="button"
        class="scroll-bottom-fab"
        data-testid="scroll-to-bottom-fab"
        :title="t('stageB.scrollToBottom')"
        :aria-label="t('stageB.scrollToBottom')"
        @click="handleClickScrollFab"
      >
        <span v-if="unreadWhileScrolledUp > 0" class="fab-unread-badge">
          {{ unreadWhileScrolledUp > 99 ? '99+' : unreadWhileScrolledUp }}
        </span>
        <ChatIcon name="arrow-down" :size="18" :stroke-width="2.1" />
      </button>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import MediaMessageBubble from '@/components/MediaMessageBubble.vue';
import FormattedMessageText from '@/components/chat/FormattedMessageText.vue';
import { formatBurnRemaining } from '@/composables/useBurnTimer';
import { hasMediaObjectUrl } from '@/utils/mediaUrlRegistry';
import { focusMenuContainer, handleContextMenuKeydown } from '@/utils/menuKeyboardNav';
import { computeMessageGrouping } from '@/utils/messageGrouping';
import { triggerNativeHaptic } from '@/utils/nativePlatform';
import { computeSwipeReplyOffset, formatMessageQuoteSummary } from '@/utils/quoteSummary';
import {
  animatingMessages,
  burningOutIds,
  clearMessageAnimating,
  type MessageMotionKind
} from '@/utils/visualTrust';
import type { LocalConversation } from '@/types/contact';
import { PRESET_REACTION_EMOJIS, type LocalMessage } from '@/types/message';

const FLOATING_QUICK_EMOJIS = ['👍', '❤️', '😂'] as const;
const BASE64_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MENU_EDGE_PADDING = 12;
const SCROLL_FAB_THRESHOLD = 160;

const props = defineProps<{
  conversation: LocalConversation;
  messages: LocalMessage[];
  currentUserId: number;
  burnNowTick: number;
  hasMoreHistory: boolean;
  loadingOlder: boolean;
  highlightedMsgId: string | null;
  selectionMode: boolean;
  selectedIds: ReadonlySet<string>;
  isSavedMessages?: boolean;
  isPeerTyping?: boolean;
  firstUnreadMsgId?: string | null;
  hasPinnedBar?: boolean;
}>();

const emit = defineEmits<{
  (e: 'load-older'): void;
  (e: 'jump-to-message', msgId: string): void;
  (e: 'open-lightbox', payload: { url: string; fileName: string; viewOnce: boolean; message: LocalMessage }): void;
  (e: 'open-safety'): void;
  (e: 'inspect-crypto', msg: LocalMessage): void;
  (e: 'retry', msg: LocalMessage): void;
  (e: 'reply', msg: LocalMessage): void;
  (e: 'edit', msg: LocalMessage): void;
  (e: 'copy', msg: LocalMessage): void;
  (e: 'forward', msg: LocalMessage): void;
  (e: 'revoke', msg: LocalMessage): void;
  (e: 'delete-local', msg: LocalMessage): void;
  (e: 'toggle-reaction', payload: { message: LocalMessage; emoji: string }): void;
  (e: 'toggle-pin', msg: LocalMessage): void;
  (e: 'enter-select', msgId: string): void;
  (e: 'toggle-select', msgId: string): void;
}>();

const { t } = useI18n();
const listRef = ref<HTMLElement | null>(null);
const ctxMenuRef = ref<HTMLElement | null>(null);
const messageEls = new Map<string, HTMLElement>();
const showScrollFab = ref(false);
const unreadWhileScrolledUp = ref(0);

const groupMetaList = computed(() =>
  computeMessageGrouping(props.messages, { firstUnreadMsgId: props.firstUnreadMsgId })
);

interface CryptoWaveFrame {
  plainHead: string;
  cipherSpan: string;
  plainTail: string;
}

const animatedFrameMap = reactive(new Map<string, CryptoWaveFrame>());
const justLockedIds = reactive(new Set<string>());
const freshMessageIds = reactive(new Set<string>());
const replyPopIds = reactive(new Set<string>());
const swipeState = reactive<{
  msgId: string | null;
  offsetPx: number;
  armed: boolean;
  axis: 'none' | 'x' | 'y';
  hapticFired: boolean;
}>({
  msgId: null,
  offsetPx: 0,
  armed: false,
  axis: 'none',
  hapticFired: false
});
const activeRafIds = new Map<string, number>();
let prevPeerIdForArrive: number | null = props.conversation.peerId;
let prevLastMsgIdForArrive: string | null =
  props.messages.length > 0 ? props.messages[props.messages.length - 1].id : null;
let prevMsgLenForArrive = props.messages.length;

watch(
  () => [props.conversation.peerId, props.messages.length] as const,
  ([peerId, len]) => {
    const tailId = len > 0 ? props.messages[len - 1].id : null;
    if (peerId !== prevPeerIdForArrive) {
      freshMessageIds.clear();
      prevPeerIdForArrive = peerId;
      prevLastMsgIdForArrive = tailId;
      prevMsgLenForArrive = len;
      return;
    }

    if (
      !props.loadingOlder &&
      len > prevMsgLenForArrive &&
      tailId &&
      tailId !== prevLastMsgIdForArrive &&
      !animatingMessages.has(tailId)
    ) {
      freshMessageIds.add(tailId);
      setTimeout(() => {
        freshMessageIds.delete(tailId);
      }, 260);
    }

    prevLastMsgIdForArrive = tailId;
    prevMsgLenForArrive = len;
  }
);

watch(
  () => props.isPeerTyping,
  (typing) => {
    if (typing && !props.isSavedMessages && isNearBottom()) {
      scrollToBottom(true);
    }
  }
);
const activeBubbleKinds = reactive(new Map<string, MessageMotionKind>());

let longPressTimer: ReturnType<typeof setTimeout> | null = null;
let scrollRafId: number | null = null;
let touchStartX = 0;
let touchStartY = 0;

const ctxMenu = reactive<{
  visible: boolean;
  ready: boolean;
  x: number;
  y: number;
  originX: 'left' | 'right';
  originY: 'top' | 'bottom';
  msg: LocalMessage | null;
}>({
  visible: false,
  ready: false,
  x: 0,
  y: 0,
  originX: 'left',
  originY: 'top',
  msg: null
});

function setMessageEl(id: string, el: HTMLElement | null): void {
  if (el) messageEls.set(id, el);
  else messageEls.delete(id);
}

function canEditMessage(msg: LocalMessage): boolean {
  return msg.direction === 'out' && msg.contentType === 'text' && msg.status !== 'revoked';
}

function canForwardMessage(msg: LocalMessage): boolean {
  if (msg.status === 'revoked' || msg.contentType === 'system' || msg.isViewOnce) return false;
  return (
    msg.contentType === 'text' ||
    msg.contentType === 'image' ||
    msg.contentType === 'video' ||
    msg.contentType === 'file' ||
    msg.contentType === 'audio'
  );
}

function isSelectableMessage(msg: LocalMessage): boolean {
  return msg.contentType !== 'system' && msg.status !== 'revoked';
}

function isBurnUrgent(msg: LocalMessage): boolean {
  if (msg.burnTtlSeconds <= 0 || msg.burnAt === null) return false;
  const remain = msg.burnAt - props.burnNowTick;
  return remain > 0 && remain <= 2000;
}

function hasPersistentMeta(msg: LocalMessage): boolean {
  return (
    msg.burnTtlSeconds > 0 ||
    msg.status === 'failed' ||
    msg.status === 'sending' ||
    msg.status === 'queued' ||
    Boolean(msg.editedAt)
  );
}

function isInlineTextFlow(msg: LocalMessage): boolean {
  return (
    msg.contentType === 'text' &&
    msg.status !== 'failed' &&
    !msg.plaintextPayload.text.includes('```')
  );
}

function inlineMetaSpacerWidth(msg: LocalMessage): string {
  let width = 44; // 35px time + 9px breathing gap
  if (msg.direction === 'out') width += 17;
  if (msg.editedAt) width += 38;
  if (msg.burnTtlSeconds > 0) width += 48;
  if (justLockedIds.has(msg.id)) width += 16;
  return `${width}px`;
}

function isFramelessImage(msg: LocalMessage): boolean {
  return msg.contentType === 'image' && !msg.isViewOnce && msg.status !== 'failed';
}

function isCompactVoiceBubble(msg: LocalMessage): boolean {
  return msg.contentType === 'audio' && msg.status !== 'failed';
}

function isLoadedFramelessImage(msg: LocalMessage): boolean {
  return isFramelessImage(msg) && hasMediaObjectUrl(msg.id);
}

function isFramelessVideoPoster(msg: LocalMessage): boolean {
  return msg.contentType === 'video' && msg.status !== 'failed' && !hasMediaObjectUrl(msg.id);
}

function hasMediaCaption(msg: LocalMessage): boolean {
  if (!isFramelessImage(msg) && msg.contentType !== 'video') return false;
  return Boolean(msg.plaintextPayload.text?.trim());
}

function statusTooltip(status: LocalMessage['status']): string {
  switch (status) {
    case 'queued':
      return t('chat.statusQueued');
    case 'sending':
      return t('chat.statusSending');
    case 'sent':
      return t('chat.statusSent');
    case 'delivered':
      return t('chat.statusDelivered');
    case 'read':
      return t('chat.statusRead');
    case 'failed':
      return t('chat.statusFailedRetry');
    default:
      return '';
  }
}

function reactionEntries(msg: LocalMessage): Array<[string, number[]]> {
  return Object.entries(msg.reactions ?? {}).filter(([, users]) => Array.isArray(users) && users.length > 0);
}

function bubbleMotionClass(msgId: string): string {
  const kind = activeBubbleKinds.get(msgId);
  if (kind === 'encrypt-out') return 'anim-out-enter';
  if (kind === 'decrypt-in') return 'anim-in-enter';
  return '';
}

function cipherCharFor(source: string, index: number, tick: number): string {
  const srcIdx = (index * 11 + tick) % source.length;
  return source[srcIdx];
}

function buildCipherSlice(text: string, start: number, end: number, source: string, tick: number): string {
  let out = '';
  for (let i = start; i < end; i += 1) {
    const ch = text[i];
    out += ch === '\n' || ch === ' ' ? ch : cipherCharFor(source, i, tick);
  }
  return out;
}

function runTextCryptoWave(msg: LocalMessage, kind: MessageMotionKind): void {
  if (activeRafIds.has(msg.id)) return;
  const fullText = msg.plaintextPayload.text;
  if (!fullText) {
    clearMessageAnimating(msg.id);
    return;
  }

  // Cap animated prefix to 96 chars for long texts (>200 chars) to prevent paragraph height jitter
  const animLen = fullText.length > 200 ? 96 : fullText.length;
  const suffix = fullText.slice(animLen);
  const resolveCipherSource = (): string => {
    const latest = props.messages.find((m) => m.id === msg.id) ?? msg;
    return latest.cryptoProof?.ciphertextPreview && latest.cryptoProof.ciphertextPreview.length >= 16
      ? latest.cryptoProof.ciphertextPreview
      : BASE64_CHARSET;
  };

  // Deliberate cinema-grade pacing so users clearly witness plaintext <-> ciphertext transformation
  const durationMs = kind === 'encrypt-out' ? 920 : 960;
  const startMs = performance.now();
  activeBubbleKinds.set(msg.id, kind);

  const step = (now: number) => {
    const elapsed = now - startMs;
    if (elapsed >= durationMs) {
      animatedFrameMap.delete(msg.id);
      activeRafIds.delete(msg.id);
      clearMessageAnimating(msg.id);
      if (kind === 'encrypt-out') {
        justLockedIds.add(msg.id);
        setTimeout(() => {
          justLockedIds.delete(msg.id);
        }, 720);
      }
      setTimeout(() => {
        activeBubbleKinds.delete(msg.id);
      }, 80);
      return;
    }

    const tick = Math.floor(elapsed / 52);
    const cipherSource = resolveCipherSource();

    if (kind === 'encrypt-out') {
      // Phase 1 (0..380ms): Plaintext sweeps left-to-right into glowing emerald Base64 ciphertext
      // Hold (380..520ms): Brief full-ciphertext hold so the encrypted payload is unmistakably visible
      // Phase 2 (520..920ms): Ciphertext locks & smoothly settles back to crisp readable plaintext
      if (elapsed < 380) {
        const p = elapsed / 380;
        const eased = 1 - Math.pow(1 - p, 2);
        const encryptedCount = Math.min(animLen, Math.max(1, Math.ceil(eased * animLen)));
        animatedFrameMap.set(msg.id, {
          plainHead: '',
          cipherSpan: buildCipherSlice(fullText, 0, encryptedCount, cipherSource, tick),
          plainTail: fullText.slice(encryptedCount, animLen) + suffix
        });
      } else if (elapsed < 520) {
        animatedFrameMap.set(msg.id, {
          plainHead: '',
          cipherSpan: buildCipherSlice(fullText, 0, animLen, cipherSource, tick),
          plainTail: suffix
        });
      } else {
        const p = (elapsed - 520) / 400;
        const eased = 1 - Math.pow(1 - p, 3);
        const revealedCount = Math.min(animLen, Math.floor(eased * animLen));
        animatedFrameMap.set(msg.id, {
          plainHead: fullText.slice(0, revealedCount),
          cipherSpan: buildCipherSlice(fullText, revealedCount, animLen, cipherSource, tick),
          plainTail: suffix
        });
      }
    } else {
      // Incoming decrypt-in:
      // Phase 1 (0..220ms): Arrives visibly as real received Base64 wire ciphertext
      // Phase 2 (220..960ms): Smoothly decodes left-to-right from real ciphertext into plaintext
      if (elapsed < 220) {
        animatedFrameMap.set(msg.id, {
          plainHead: '',
          cipherSpan: buildCipherSlice(fullText, 0, animLen, cipherSource, tick),
          plainTail: suffix
        });
      } else {
        const p = (elapsed - 220) / 740;
        const eased = 1 - Math.pow(1 - p, 3);
        const revealedCount = Math.min(animLen, Math.floor(eased * animLen));
        animatedFrameMap.set(msg.id, {
          plainHead: fullText.slice(0, revealedCount),
          cipherSpan: buildCipherSlice(fullText, revealedCount, animLen, cipherSource, tick),
          plainTail: suffix
        });
      }
    }

    const raf = requestAnimationFrame(step);
    activeRafIds.set(msg.id, raf);
  };

  const firstRaf = requestAnimationFrame(step);
  activeRafIds.set(msg.id, firstRaf);
}

watch(
  () => props.messages.map((m) => `${m.id}:${animatingMessages.get(m.id) ?? ''}`),
  () => {
    for (const msg of props.messages) {
      const kind = animatingMessages.get(msg.id);
      if (kind && msg.contentType === 'text' && !activeRafIds.has(msg.id)) {
        runTextCryptoWave(msg, kind);
      }
    }
  },
  { immediate: true }
);

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function shouldShowDateDivider(index: number): boolean {
  if (index === 0) return true;
  return dayKey(props.messages[index].createdAt) !== dayKey(props.messages[index - 1].createdAt);
}

function formatDateDivider(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (dayKey(ms) === dayKey(now.getTime())) {
    return t('chat.dateToday');
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(ms) === dayKey(yesterday.getTime())) {
    return t('chat.dateYesterday');
  }
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (d.getFullYear() === now.getFullYear()) {
    return `${mm}-${dd}`;
  }
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function formatMsgTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getQuotedAuthor(replyId: string): string {
  const target = props.messages.find((m) => m.id === replyId);
  if (!target) return t('chat.origMsgFallback');
  if (target.direction === 'out') return t('chat.meLabel');
  return (
    props.conversation.remark ||
    props.conversation.peerNickname ||
    props.conversation.peerUsername ||
    t('chat.peerLabel')
  );
}

function getQuotedSnippet(replyId: string): string {
  const target = props.messages.find((m) => m.id === replyId);
  return formatMessageQuoteSummary(target, (k, p) => (p ? t(k, p) : t(k)));
}

function distanceFromBottom(): number {
  const el = listRef.value;
  if (!el) return 0;
  return el.scrollHeight - el.scrollTop - el.clientHeight;
}

function isNearBottom(): boolean {
  return distanceFromBottom() <= SCROLL_FAB_THRESHOLD;
}

function notifyNewMessagesWhileScrolledUp(delta: number): void {
  if (delta <= 0) return;
  unreadWhileScrolledUp.value += delta;
  showScrollFab.value = true;
}

function resetScrollFab(): void {
  showScrollFab.value = false;
  unreadWhileScrolledUp.value = 0;
}

function handleClickScrollFab(): void {
  unreadWhileScrolledUp.value = 0;
  scrollToBottom(true);
}

function handleScroll(): void {
  if (ctxMenu.visible) {
    closeContextMenu();
  }
  if (scrollRafId !== null) return;

  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = null;
    const el = listRef.value;
    if (!el) return;

    const dist = distanceFromBottom();
    if (dist > SCROLL_FAB_THRESHOLD) {
      showScrollFab.value = true;
    } else {
      showScrollFab.value = false;
      unreadWhileScrolledUp.value = 0;
    }

    if (!props.hasMoreHistory || props.loadingOlder) return;
    if (el.scrollTop <= 48) {
      emit('load-older');
    }
  });
}

function handleRowClick(msg: LocalMessage): void {
  if (props.selectionMode && isSelectableMessage(msg)) {
    emit('toggle-select', msg.id);
  }
}

async function openContextMenuAt(clickX: number, clickY: number, msg: LocalMessage): Promise<void> {
  if (props.selectionMode) return;
  ctxMenu.visible = true;
  ctxMenu.ready = false;
  ctxMenu.msg = msg;
  ctxMenu.x = 0;
  ctxMenu.y = 0;

  await nextTick();
  const menuEl = ctxMenuRef.value;
  if (!menuEl || !ctxMenu.visible) return;

  const rect = menuEl.getBoundingClientRect();
  const width = rect.width || 196;
  const height = rect.height || 260;

  if (clickY + height > window.innerHeight - MENU_EDGE_PADDING) {
    ctxMenu.y = Math.max(MENU_EDGE_PADDING, clickY - height);
    ctxMenu.originY = 'bottom';
  } else {
    ctxMenu.y = Math.max(
      MENU_EDGE_PADDING,
      Math.min(clickY, window.innerHeight - height - MENU_EDGE_PADDING)
    );
    ctxMenu.originY = 'top';
  }

  if (clickX + width > window.innerWidth - MENU_EDGE_PADDING) {
    ctxMenu.x = Math.max(MENU_EDGE_PADDING, clickX - width);
    ctxMenu.originX = 'right';
  } else {
    ctxMenu.x = Math.max(
      MENU_EDGE_PADDING,
      Math.min(clickX, window.innerWidth - width - MENU_EDGE_PADDING)
    );
    ctxMenu.originX = 'left';
  }

  ctxMenu.ready = true;
  focusMenuContainer(menuEl);
}

function onContextMenuKeydown(event: KeyboardEvent): void {
  handleContextMenuKeydown(event, ctxMenuRef.value, closeContextMenu);
}

function openMenuFromTrigger(event: MouseEvent, msg: LocalMessage): void {
  const trigger = event.currentTarget as HTMLElement | null;
  if (!trigger) {
    void openContextMenuAt(event.clientX, event.clientY, msg);
    return;
  }
  const rect = trigger.getBoundingClientRect();
  void openContextMenuAt(rect.left, rect.bottom + 6, msg);
}

function triggerQuickReplyPop(msg: LocalMessage): void {
  replyPopIds.add(msg.id);
  setTimeout(() => {
    replyPopIds.delete(msg.id);
  }, 240);
  emit('reply', msg);
}

function handleBubbleDblClick(event: MouseEvent, msg: LocalMessage): void {
  if (props.selectionMode || msg.status === 'revoked' || msg.contentType === 'system') return;
  const targetEl = event.target as HTMLElement | null;
  if (targetEl?.closest('button, a, video, audio, img, input, textarea, pre, code')) {
    return;
  }
  window.getSelection?.()?.removeAllRanges?.();
  triggerQuickReplyPop(msg);
}

function bubbleSwipeStyle(msgId: string): Record<string, string> | undefined {
  if (swipeState.msgId !== msgId || swipeState.offsetPx === 0) {
    return undefined;
  }
  return {
    transform: `translate3d(${swipeState.offsetPx}px, 0, 0)`,
    transition: 'none'
  };
}

function resetSwipeState(): void {
  swipeState.msgId = null;
  swipeState.offsetPx = 0;
  swipeState.armed = false;
  swipeState.axis = 'none';
  swipeState.hapticFired = false;
}

function handleTouchStart(event: TouchEvent, msg: LocalMessage): void {
  if (props.selectionMode || event.touches.length !== 1) return;
  cancelLongPress();
  const touch = event.touches[0];
  touchStartX = touch.clientX;
  touchStartY = touch.clientY;
  swipeState.msgId = msg.id;
  swipeState.offsetPx = 0;
  swipeState.armed = false;
  swipeState.axis = 'none';
  swipeState.hapticFired = false;
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    resetSwipeState();
    void openContextMenuAt(touchStartX, touchStartY, msg);
  }, 450);
}

function handleTouchMove(event: TouchEvent): void {
  if (event.touches.length !== 1) return;
  const touch = event.touches[0];
  const dx = touch.clientX - touchStartX;
  const dy = touch.clientY - touchStartY;

  if (longPressTimer && Math.hypot(dx, dy) > 10) {
    cancelLongPress();
  }

  if (!swipeState.msgId || props.selectionMode) return;

  if (swipeState.axis === 'none') {
    if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      swipeState.axis = 'x';
    } else if (Math.abs(dy) > 10 || dx > 10) {
      swipeState.axis = 'y';
      swipeState.offsetPx = 0;
      swipeState.armed = false;
      return;
    } else {
      return;
    }
  }

  if (swipeState.axis === 'x') {
    if (event.cancelable) {
      event.preventDefault();
    }
    const sample = computeSwipeReplyOffset(dx);
    swipeState.offsetPx = sample.offsetPx;
    swipeState.armed = sample.armed;
    if (sample.armed && !swipeState.hapticFired) {
      swipeState.hapticFired = true;
      void triggerNativeHaptic('light');
    } else if (!sample.armed) {
      swipeState.hapticFired = false;
    }
  }
}

function handleTouchEnd(msg: LocalMessage): void {
  cancelLongPress();
  const shouldReply = swipeState.msgId === msg.id && swipeState.armed;
  resetSwipeState();
  if (shouldReply && !props.selectionMode && msg.status !== 'revoked' && msg.contentType !== 'system') {
    triggerQuickReplyPop(msg);
  }
}

function handleTouchCancel(): void {
  cancelLongPress();
  resetSwipeState();
}

function cancelLongPress(): void {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

function closeContextMenu(): void {
  ctxMenu.visible = false;
  ctxMenu.ready = false;
  ctxMenu.msg = null;
}

function isContextMenuOpen(): boolean {
  return ctxMenu.visible;
}

function canPinMessage(msg: LocalMessage): boolean {
  return !msg.isViewOnce && msg.status !== 'revoked' && msg.contentType !== 'system';
}

function runReaction(emoji: string): void {
  const msg = ctxMenu.msg;
  closeContextMenu();
  if (msg) {
    emit('toggle-reaction', { message: msg, emoji });
  }
}

function runCtx(action: string): void {
  const msg = ctxMenu.msg;
  closeContextMenu();
  if (!msg) return;
  if (action === 'reply') emit('reply', msg);
  else if (action === 'edit') emit('edit', msg);
  else if (action === 'copy') emit('copy', msg);
  else if (action === 'forward') emit('forward', msg);
  else if (action === 'pin') emit('toggle-pin', msg);
  else if (action === 'select') emit('enter-select', msg.id);
  else if (action === 'inspect') emit('inspect-crypto', msg);
  else if (action === 'revoke') emit('revoke', msg);
  else if (action === 'delete') emit('delete-local', msg);
}

function scrollToBottom(smooth = false): void {
  void nextTick(() => {
    const el = listRef.value;
    if (!el) return;
    if (smooth && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    showScrollFab.value = false;
    unreadWhileScrolledUp.value = 0;
  });
}

function scrollToMessage(id: string): boolean {
  const el = messageEls.get(id);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return true;
}

function hasMessageEl(id: string): boolean {
  return messageEls.has(id);
}

async function preserveScrollAround(task: () => Promise<void>): Promise<void> {
  const el = listRef.value;
  const prevHeight = el?.scrollHeight ?? 0;
  const prevTop = el?.scrollTop ?? 0;
  await task();
  await nextTick();
  if (el) {
    const delta = el.scrollHeight - prevHeight;
    if (delta > 0) {
      el.scrollTop = prevTop + delta;
    }
  }
}

onMounted(() => {
  window.addEventListener('click', closeContextMenu);
  window.addEventListener('resize', closeContextMenu);
});

onBeforeUnmount(() => {
  window.removeEventListener('click', closeContextMenu);
  window.removeEventListener('resize', closeContextMenu);
  cancelLongPress();
  if (scrollRafId !== null) {
    cancelAnimationFrame(scrollRafId);
    scrollRafId = null;
  }
  for (const raf of activeRafIds.values()) {
    cancelAnimationFrame(raf);
  }
  activeRafIds.clear();
});

defineExpose({
  scrollToBottom,
  scrollToMessage,
  hasMessageEl,
  preserveScrollAround,
  closeContextMenu,
  isContextMenuOpen,
  isNearBottom,
  notifyNewMessagesWhileScrolledUp,
  resetScrollFab
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.message-list-shell {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 24px;
  display: flex;
  flex-direction: column;
  background-image: radial-gradient(@canvas-dot 1px, transparent 1px);
  background-size: 22px 22px;
}

.message-stream {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 18px 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: stream-switch-in 170ms @ease-out-expo both;
}

.message-list-shell.has-pinned-bar {
  .message-stream {
    padding-top: 64px;
  }

  .date-divider {
    top: 60px;
  }
}

@keyframes stream-switch-in {
  from {
    opacity: 0.4;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.saved-contract-icon {
  background: linear-gradient(135deg, #2b82e6 0%, #4f46e5 100%) !important;
  box-shadow: 0 6px 16px rgba(43, 130, 230, 0.28) !important;
}

.unread-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 4px 6px;
}

.unread-divider-line {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, @accent-color, transparent);
  opacity: 0.45;
}

.unread-divider-pill {
  font-size: 11.5px;
  font-weight: 600;
  color: @accent-color;
  background-color: @bg-surface;
  border: 1px solid @accent-soft;
  box-shadow: @bubble-shadow;
  padding: 3px 12px;
  border-radius: 999px;
  white-space: nowrap;
}

.scroll-bottom-fab {
  position: absolute;
  right: max(20px, calc((100% - 820px) / 2 - 52px));
  bottom: 18px;
  z-index: 30;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 1px solid @glass-border;
  background: @glass-bg;
  backdrop-filter: blur(12px) saturate(160%);
  -webkit-backdrop-filter: blur(12px) saturate(160%);
  box-shadow: @elevated-shadow;
  color: @text-primary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.16s @ease-spring, color 0.14s ease, border-color 0.14s ease;

  &:hover {
    transform: translateY(-2px);
    color: @accent-color;
    border-color: @accent-soft;
  }

  &:active {
    transform: translateY(0) scale(0.95);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.fab-unread-badge {
  position: absolute;
  top: -8px;
  right: -4px;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 999px;
  background: linear-gradient(135deg, #2b82e6 0%, #1d6fd1 100%);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 8px rgba(43, 130, 230, 0.36);
}

.fab-pop-enter-active,
.fab-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.2s @ease-spring;
}

.fab-pop-enter-from,
.fab-pop-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.86);
}

.contract-card {
  align-self: center;
  max-width: 356px;
  margin: 4px 0 14px;
  padding: 16px 20px;
  border-radius: 20px;
  background: @glass-bg;
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
}

.contract-icon {
  width: 40px;
  height: 40px;
  border-radius: 14px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #ffffff;
  box-shadow: 0 6px 16px @verified-glow;
  display: flex;
  align-items: center;
  justify-content: center;
}

.contract-title {
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
}

.contract-desc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: @text-secondary;
}

.contract-action-btn {
  margin-top: 4px;
  border: 1px solid @glass-border;
  background-color: @bg-surface;
  color: @accent-color;
  font-size: 12px;
  font-weight: 500;
  padding: 5px 12px;
  border-radius: 999px;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease;

  &:hover {
    border-color: @accent-color;
    background-color: @bg-active;
  }
}

.empty-messages {
  margin: auto;
  padding: 8px 16px;
  border-radius: 999px;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  font-size: 13px;
  color: @text-muted;
}

.history-loader {
  display: flex;
  justify-content: center;
  padding: 2px 0 6px;
}

.load-older-btn {
  border: none;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  color: @text-secondary;
  font-size: 12px;
  padding: 4px 12px;
  border-radius: 999px;
  cursor: pointer;

  &:hover:not(:disabled) {
    color: @accent-color;
  }

  &:disabled {
    opacity: 0.65;
    cursor: default;
  }
}

.date-divider {
  position: sticky;
  top: 8px;
  z-index: 8;
  pointer-events: none;
  display: flex;
  justify-content: center;
  margin: 8px 0 6px;
}

.date-pill {
  font-size: 11.5px;
  font-weight: 600;
  color: @text-secondary;
  background: @bg-elevated;
  backdrop-filter: blur(14px) saturate(160%);
  -webkit-backdrop-filter: blur(14px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow;
  padding: 3px 12px;
  border-radius: 999px;
}

.msg-row {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  width: 100%;
  margin-top: 8px;
  transition: background-color 180ms ease;
  border-radius: @radius-md;
  padding: 1px 6px;

  &:hover,
  &:focus-within {
    z-index: 18;
  }

  &.is-grouped-prev {
    margin-top: 0;
  }

  &.is-highlighted {
    animation: msg-highlight-pulse 1.6s ease-out both;
  }

  &.is-fresh-arrive {
    animation: msg-arrive 190ms @ease-out-expo both;
  }

  &.is-selectable {
    cursor: pointer;
  }

  &.is-selected {
    background-color: @bg-active;
  }

  &.is-burning-out {
    opacity: 0;
    transform: scale(0.94) translateY(-4px);
    filter: blur(3px);
    pointer-events: none;
    transition:
      opacity 220ms cubic-bezier(0.4, 0, 1, 1),
      transform 220ms cubic-bezier(0.4, 0, 1, 1),
      filter 220ms cubic-bezier(0.4, 0, 1, 1);
  }
}

/* 统一最左侧多选勾选槽：平滑展开、零气泡宽幅塌缩 */
.select-slot {
  width: 0;
  opacity: 0;
  overflow: hidden;
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  flex-shrink: 0;
  transition: width 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;

  &.open {
    width: 32px;
    opacity: 1;
  }
}

.select-circle {
  width: 22px;
  height: 22px;
  margin-top: 8px;
  border-radius: 50%;
  border: 1.8px solid @text-muted;
  background: transparent;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);

  &.checked {
    border-color: @accent-color;
    background-color: @accent-color;
    transform: scale(1.06);
  }
}

.msg-body-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.is-out .msg-body-col {
  align-items: flex-end;
}

.is-in .msg-body-col {
  align-items: flex-start;
}

.system-warning-pill {
  margin: 4px auto;
  max-width: 82%;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  padding: 5px 14px;
  border-radius: 999px;
  text-align: center;
}

.revoked-pill {
  margin: 2px auto;
  font-size: 12px;
  color: @text-muted;
  background-color: @bg-subtle;
  padding: 4px 12px;
  border-radius: 999px;
}

.bubble-wrap {
  position: relative;
  max-width: min(70%, 540px);
  display: flex;
  flex-direction: column;
  gap: 4px;
  -webkit-touch-callout: none;
  touch-action: pan-y;
  transition: transform 200ms @ease-spring;

  &.is-reply-pop {
    animation: quick-reply-pop 220ms @ease-spring;
  }

  &:hover .hover-actions,
  &:focus-within .hover-actions {
    opacity: 1;
    transform: translateY(0) scale(1);
    pointer-events: auto;
  }

  &.anim-out-enter {
    animation: bubble-out-pop 240ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  &.anim-in-enter {
    animation: bubble-in-slide 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }
}

@keyframes bubble-out-pop {
  from {
    opacity: 0.72;
    transform: translateY(6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes bubble-in-slide {
  from {
    opacity: 0.55;
    transform: translateX(-14px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes quick-reply-pop {
  0%,
  100% {
    transform: translateX(0);
  }
  45% {
    transform: translateX(-8px) scale(0.99);
  }
}

.swipe-reply-badge {
  position: absolute;
  right: -36px;
  top: 50%;
  transform: translateY(-50%) scale(0.82);
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: @glass-bg;
  border: 1px solid @glass-border;
  color: @text-secondary;
  box-shadow: @bubble-shadow;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.72;
  pointer-events: none;
  transition:
    transform @dur-fast @ease-spring,
    background-color @dur-fast ease,
    color @dur-fast ease,
    opacity @dur-fast ease;

  &.armed {
    opacity: 1;
    transform: translateY(-50%) scale(1.08);
    background-color: @accent-color;
    border-color: transparent;
    color: #ffffff;
  }
}

.is-out .bubble-wrap {
  align-items: flex-end;
}

/* 零文档流占位的毛玻璃顶部悬浮操作胶囊 */
.hover-actions {
  position: absolute;
  top: -34px;
  z-index: 24;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 6px;
  border-radius: 999px;
  background-color: @glass-bg;
  backdrop-filter: blur(14px) saturate(160%);
  -webkit-backdrop-filter: blur(14px) saturate(160%);
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow;
  white-space: nowrap;
  opacity: 0;
  transform: translateY(4px) scale(0.96);
  pointer-events: none;
  transition: opacity 150ms ease, transform 160ms @ease-spring;

  /* 透明鼠标桥接区，填满胶囊与气泡之间的缝隙，防止鼠标移向胶囊时闪烁消失 */
  &::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    height: 10px;
  }
}

/* 对方消息靠左 -> 胶囊左对齐向右展开，绝不向左捅穿容器 */
.is-in .hover-actions {
  left: 0;
  right: auto;
}

/* 己方消息靠右 -> 胶囊右对齐向左展开，绝不向右卡出屏幕 */
.is-out .hover-actions {
  right: 0;
  left: auto;
}

/* 首条消息防止贴顶被裁切：自动翻转到气泡下方 */
.is-first-row .hover-actions {
  top: auto;
  bottom: -34px;
  transform: translateY(-4px) scale(0.96);

  &::after {
    top: auto;
    bottom: 100%;
  }
}

@media (hover: none), (max-width: 767px) {
  .hover-actions {
    display: none !important;
  }
}

.float-emoji-btn {
  border: none;
  background: transparent;
  font-size: 14px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.12s ease, transform 0.12s ease;

  &:hover {
    background-color: @bg-hover;
    transform: scale(1.16);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 1px;
  }
}

.float-sep {
  width: 1px;
  height: 14px;
  background-color: @glass-border;
  margin: 0 2px;
}

.float-icon-btn {
  border: none;
  background: transparent;
  color: @text-secondary;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 1px;
  }
}

.msg-bubble {
  position: relative;
  padding: 8px 13px 7px;
  border-radius: 18px 18px 18px 4px;
  background-color: @bubble-in-bg;
  border: 1px solid @bubble-in-border;
  box-shadow: @bubble-shadow, @top-highlight;
  color: @text-primary;
  word-break: break-word;
  min-width: 44px;
  transition: border-radius 0.16s ease, box-shadow 0.16s ease;

  &.is-inline-meta {
    padding: 7px 12px 7px;

    .msg-meta {
      position: absolute;
      right: 10px;
      bottom: 5px;
      margin-top: 0;
    }
  }

  &.is-voice-bubble {
    padding: 9px 13px 8px;

    .msg-meta {
      position: absolute;
      right: 12px;
      bottom: 8px;
      margin-top: 0;
    }
  }

  &.is-image-bubble,
  &.is-video-bubble {
    padding: 5px 6px 5px;
  }

  &.is-image-loaded {
    padding: 3px;
    min-width: 0;

    .reply-quote {
      margin: 4px 5px 5px;
      width: calc(100% - 10px);
    }

    &:not(.has-image-caption) .msg-meta {
      position: absolute;
      right: 9px;
      bottom: 9px;
      margin: 0;
      padding: 3px 8px;
      border-radius: 999px;
      background: rgba(10, 15, 28, 0.58);
      backdrop-filter: blur(8px) saturate(140%);
      -webkit-backdrop-filter: blur(8px) saturate(140%);
      color: rgba(255, 255, 255, 0.95);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
      z-index: 3;

      .msg-status {
        color: rgba(255, 255, 255, 0.86);

        &.st-read {
          color: #60a5fa;
          filter: drop-shadow(0 0 4px rgba(96, 165, 250, 0.48));
        }
      }

      .edited-tag {
        color: rgba(255, 255, 255, 0.78);
      }
    }

    &.has-image-caption .msg-meta {
      position: absolute;
      right: 11px;
      bottom: 6px;
      margin: 0;
    }
  }
}

/* 连发气泡圆角收敛（对方消息：左侧内角 18px -> 6px，仅末条保留 4px 尾角） */
.is-in.is-group-first.is-grouped-next .msg-bubble {
  border-radius: 18px 18px 18px 6px;
}

.is-in.is-grouped-prev.is-grouped-next .msg-bubble {
  border-radius: 6px 18px 18px 6px;
}

.is-in.is-grouped-prev.is-group-last .msg-bubble {
  border-radius: 6px 18px 18px 4px;
}

.is-out .msg-bubble {
  background: @bubble-out-bg;
  border: 1px solid @bubble-out-border;
  border-radius: 18px 18px 4px 18px;
  box-shadow: @bubble-shadow, @top-highlight;

  :deep(.safe-link-btn) {
    color: @link-out-color;
  }

  &:not(.is-image-loaded) {
    .msg-meta,
    .edited-tag {
      color: @out-meta-color;
    }

    .msg-status {
      color: @out-meta-color;

      &.st-queued {
        color: var(--chat-queued-color);
        animation: queued-clock-pulse 1.8s ease-in-out infinite;
      }

      &.st-delivered {
        color: @out-subtext-color;
      }

      &.st-read {
        color: @out-read-color;
      }
    }

    :deep(.voice-meta),
    :deep(.file-size) {
      color: @out-subtext-color;
    }
  }
}

/* 连发气泡圆角收敛（己方消息：右侧内角 18px -> 6px，仅末条保留 4px 尾角） */
.is-out.is-group-first.is-grouped-next .msg-bubble {
  border-radius: 18px 18px 6px 18px;
}

.is-out.is-grouped-prev.is-grouped-next .msg-bubble {
  border-radius: 18px 6px 6px 18px;
}

.is-out.is-grouped-prev.is-group-last .msg-bubble {
  border-radius: 18px 6px 4px 18px;
}

/* 同组连发消息降噪：仅末条气泡内常显时间与双勾；前序消息零内部留白，悬停时在气泡侧翼优雅浮现时间 */
.msg-row.is-quiet-meta {
  .msg-meta-spacer {
    display: none;
  }

  .msg-meta {
    opacity: 0;
    pointer-events: none;
    transition: opacity 150ms ease;
  }

  .msg-bubble.is-inline-meta .msg-meta {
    top: 50%;
    bottom: auto;
    transform: translateY(-50%);
    white-space: nowrap;
  }

  &.is-in .msg-bubble.is-inline-meta .msg-meta {
    left: calc(100% + 8px);
    right: auto;
  }

  &.is-out .msg-bubble.is-inline-meta .msg-meta {
    right: calc(100% + 8px);
    left: auto;
  }

  .bubble-wrap:hover .msg-meta,
  .bubble-wrap:focus-within .msg-meta {
    opacity: 0.88;
  }
}

.reply-quote {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  border: none;
  border-left: 2.5px solid @accent-color;
  background-color: rgba(43, 130, 230, 0.08);
  border-radius: 6px;
  padding: 4px 8px;
  margin-bottom: 6px;
  cursor: pointer;
  text-align: left;
  transition: background-color @dur-fast ease;

  &:hover {
    background-color: @accent-soft;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.is-out .reply-quote {
  background-color: rgba(37, 99, 235, 0.12);
}

.quote-author {
  font-size: 11px;
  font-weight: 600;
  color: @accent-color;
}

.quote-text {
  font-size: 12px;
  color: @text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.msg-text {
  font-size: var(--chat-msg-font-size, 14.5px);
  line-height: var(--chat-msg-line-height, 1.5);
  white-space: pre-wrap;
}

.msg-meta-spacer {
  display: inline-block;
  height: 14px;
  vertical-align: bottom;
  pointer-events: none;
}

.cipher-wave-chars {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13.5px;
  letter-spacing: 0.02em;
  color: @verified-color;
  text-shadow: 0 0 8px @verified-glow;
}

.msg-meta {
  margin-top: 3px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: @text-muted;
}

.lock-flash-icon {
  display: inline-flex;
  align-items: center;
  color: @verified-color;
  filter: drop-shadow(0 0 4px @verified-glow);
  animation: lock-glow 700ms @ease-spring forwards;
}

@keyframes lock-glow {
  0% {
    opacity: 0;
    transform: scale(0.6);
  }
  30% {
    opacity: 1;
    transform: scale(1.18);
  }
  70% {
    opacity: 1;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(0.92);
  }
}

.edited-tag {
  font-size: 10.5px;
  color: @text-muted;
  font-style: italic;
}

.burn-pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: @burn-color;
  background-color: @burn-bg;
  padding: 2px 6px;
  border-radius: 999px;

  &.armed {
    color: @danger-color;
    background-color: rgba(220, 38, 38, 0.14);
    font-weight: 600;
  }

  &.urgent {
    animation: burn-urgent-pulse 0.7s infinite ease-in-out;
  }
}

@keyframes burn-urgent-pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.07);
    opacity: 0.72;
  }
}

.msg-status {
  display: inline-flex;
  align-items: center;
  color: @text-muted;

  &.st-queued {
    color: var(--chat-queued-color);
    opacity: 0.96;
    animation: queued-clock-pulse 1.8s ease-in-out infinite;
  }

  &.st-sending {
    opacity: 0.65;
  }

  &.st-sent {
    color: @text-muted;
    opacity: 0.85;
  }

  &.st-delivered {
    color: @text-secondary;
  }

  &.st-read {
    color: @accent-color;
    filter: drop-shadow(0 0 3px @accent-soft);
    animation: status-read-pop 240ms @ease-spring;
  }
}

@keyframes status-read-pop {
  0% {
    transform: scale(0.86);
  }
  60% {
    transform: scale(1.16);
  }
  100% {
    transform: scale(1);
  }
}

@keyframes queued-clock-pulse {
  0%,
  100% {
    opacity: 0.96;
    transform: scale(1);
  }
  50% {
    opacity: 0.52;
    transform: scale(0.92);
  }
}

.retry-btn {
  border: none;
  background: transparent;
  color: @danger-color;
  font-size: 11px;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}

.reaction-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.reaction-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @text-primary;
  font-size: 12px;
  cursor: pointer;
  animation: reaction-pop 200ms @ease-spring both;
  transition:
    border-color @dur-fast ease,
    background-color @dur-fast ease,
    transform 120ms @ease-spring;

  &:active {
    transform: scale(0.94);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.mine {
    border-color: @accent-color;
    background-color: @bg-active;
  }
}

@keyframes msg-highlight-pulse {
  0% {
    background-color: transparent;
  }
  18% {
    background-color: rgba(250, 204, 21, 0.28);
  }
  42% {
    background-color: rgba(250, 204, 21, 0.08);
  }
  65% {
    background-color: rgba(250, 204, 21, 0.22);
  }
  100% {
    background-color: transparent;
  }
}

@keyframes msg-arrive {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes reaction-pop {
  from {
    opacity: 0;
    transform: scale(0.75);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.typing-indicator-row {
  margin-top: 8px;
}

.typing-bubble {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 11px 15px !important;
  min-height: 36px;
}

.typing-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  background-color: @text-muted;
  animation: typing-dot-bounce 1.2s ease-in-out infinite;

  &:nth-child(2) {
    animation-delay: 0.16s;
  }

  &:nth-child(3) {
    animation-delay: 0.32s;
  }
}

@keyframes typing-dot-bounce {
  0%,
  60%,
  100% {
    opacity: 0.38;
    transform: translateY(0) scale(0.88);
  }
  30% {
    opacity: 1;
    transform: translateY(-4px) scale(1.06);
  }
}

.typing-pop-enter-active {
  transition:
    opacity @dur-base @ease-out-expo,
    transform @dur-base @ease-out-expo;
}

.typing-pop-leave-active {
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.typing-pop-enter-from,
.typing-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}

.reaction-count {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: @text-secondary;
}

/* WhatsApp / Telegram 风格双层悬浮毛玻璃右键菜单 */
.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 214px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  visibility: hidden;
  opacity: 0;
  transform: scale(0.94);
  outline: none;

  &.is-ready {
    visibility: visible;
    opacity: 1;
    transform: scale(1);
    transition: transform 170ms @ease-spring, opacity 150ms ease;
  }
}

.ctx-reactions-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  padding: 5px 8px;
  border-radius: 999px;
  background: @glass-bg;
  backdrop-filter: blur(22px) saturate(180%);
  -webkit-backdrop-filter: blur(22px) saturate(180%);
  border: 1px solid @glass-border;
  box-shadow: @elevated-shadow;
}

.ctx-react-btn {
  border: none;
  background: transparent;
  font-size: 18px;
  line-height: 1;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.14s ease, transform 0.16s @ease-spring;

  &:hover {
    background-color: @bg-hover;
    transform: scale(1.26) translateY(-2px);
  }

  &:active {
    transform: scale(1.06);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 1px;
  }
}

.ctx-actions-card {
  background: @glass-bg;
  backdrop-filter: blur(22px) saturate(180%);
  -webkit-backdrop-filter: blur(22px) saturate(180%);
  border: 1px solid @glass-border;
  border-radius: 16px;
  padding: 6px;
  box-shadow: @elevated-shadow;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ctx-divider {
  height: 1px;
  background-color: @glass-border;
  margin: 4px 8px;
}

.ctx-item {
  display: flex;
  align-items: center;
  gap: 10px;
  border: none;
  background: transparent;
  text-align: left;
  padding: 8px 11px;
  font-size: 13.5px;
  font-weight: 500;
  color: @text-primary;
  border-radius: 10px;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, transform 0.12s @ease-spring;

  &:hover,
  &:focus-visible {
    background-color: @bg-hover;
    outline: none;
  }

  &:active {
    transform: scale(0.985);
  }

  &.verified-item {
    color: @verified-color;
    font-weight: 600;

    &:hover {
      background-color: @verified-bg;
    }
  }

  &.danger {
    color: @danger-color;

    &:hover {
      background-color: @danger-soft;
    }
  }
}

@media (max-width: 767px) {
  .message-list {
    padding: 0 12px;
  }

  .message-stream {
    padding: 14px 0;
  }

  .contract-card {
    max-width: 100%;
    padding: 14px 16px;
    margin: 2px 0 10px;
  }

  .bubble-wrap {
    max-width: 84%;
  }

  .scroll-bottom-fab {
    width: 44px;
    height: 44px;
    right: 14px;
    bottom: 14px;
  }
}
</style>
