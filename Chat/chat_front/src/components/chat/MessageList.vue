<template>
  <div
    ref="listRef"
    class="message-list"
    @scroll="handleScroll"
    @click="closeContextMenu"
  >
    <div v-if="messages.length === 0" class="empty-messages">
      {{ t('chat.startConversation', { name: conversation.peerNickname || conversation.peerUsername }) }}
    </div>

    <template v-else>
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

      <template v-for="(msg, index) in messages" :key="msg.id">
        <div v-if="shouldShowDateDivider(index)" class="date-divider">
          <span class="date-pill">{{ formatDateDivider(msg.createdAt) }}</span>
        </div>

        <div
          :ref="(el) => setMessageEl(msg.id, el as HTMLElement | null)"
          class="msg-row"
          :class="[
            msg.direction === 'out' ? 'is-out' : 'is-in',
            {
              'is-highlighted': highlightedMsgId === msg.id,
              'is-selectable': selectionMode && isSelectableMessage(msg),
              'is-selected': selectionMode && selectedIds.has(msg.id)
            }
          ]"
          @click="handleRowClick(msg)"
        >
          <div v-if="msg.contentType === 'system'" class="system-warning-pill">
            {{ msg.plaintextPayload.text }}
          </div>

          <div v-else-if="msg.status === 'revoked'" class="revoked-pill">
            {{ msg.direction === 'out' ? t('chat.revokedSelf') : t('chat.revokedPeer') }}
          </div>

          <div v-else class="msg-line">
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

            <div
              class="bubble-wrap"
              @contextmenu.prevent="openContextMenu($event, msg)"
            >
              <div class="msg-bubble">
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
                  v-if="msg.contentType === 'image' || msg.contentType === 'file' || msg.contentType === 'audio'"
                  :message="msg"
                  @open-lightbox="(p) => $emit('open-lightbox', p)"
                />
                <div v-else class="msg-text">{{ msg.plaintextPayload.text }}</div>

                <div class="msg-meta">
                  <span
                    v-if="msg.burnTtlSeconds > 0"
                    class="burn-pill"
                    :class="{ armed: msg.burnAt !== null }"
                    :title="msg.burnAt !== null ? t('burn.armedTip') : t('burn.waitingReadTip')"
                  >
                    <ChatIcon name="flame" :size="11" :stroke-width="2" />
                    <span>{{ formatBurnRemaining(msg.burnAt, msg.burnTtlSeconds, burnNowTick) }}</span>
                  </span>
                  <span v-if="msg.editedAt" class="edited-tag">{{ t('chat.editedTag') }}</span>
                  <span class="msg-time">{{ formatMsgTime(msg.createdAt) }}</span>
                  <span v-if="msg.direction === 'out'" class="msg-status" :class="`st-${msg.status}`">
                    <button
                      v-if="msg.status === 'failed'"
                      type="button"
                      class="retry-btn"
                      @click.stop="$emit('retry', msg)"
                    >
                      {{ t('chat.statusFailedRetry') }}
                    </button>
                    <ChatIcon
                      v-else-if="msg.status === 'sending'"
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
                  @click.stop="$emit('toggle-reaction', { message: msg, emoji })"
                >
                  <span>{{ emoji }}</span>
                  <span class="reaction-count">{{ users.length }}</span>
                </button>
              </div>

              <!-- 悬停操作条 + 快速回应 -->
              <div v-if="!selectionMode" class="hover-actions">
                <span class="quick-react-strip">
                  <button
                    v-for="emoji in PRESET_REACTION_EMOJIS"
                    :key="emoji"
                    type="button"
                    class="quick-react-btn"
                    @click.stop="$emit('toggle-reaction', { message: msg, emoji })"
                  >
                    {{ emoji }}
                  </button>
                </span>
                <button type="button" class="action-chip" @click.stop="$emit('reply', msg)">
                  {{ t('chat.reply') }}
                </button>
                <button
                  v-if="canEditMessage(msg)"
                  type="button"
                  class="action-chip"
                  @click.stop="$emit('edit', msg)"
                >
                  {{ t('chat.edit') }}
                </button>
                <button
                  v-if="msg.contentType === 'text'"
                  type="button"
                  class="action-chip"
                  @click.stop="$emit('copy', msg)"
                >
                  {{ t('chat.copy') }}
                </button>
                <button
                  v-if="canForwardMessage(msg)"
                  type="button"
                  class="action-chip"
                  @click.stop="$emit('forward', msg)"
                >
                  {{ t('chat.forward') }}
                </button>
                <button type="button" class="action-chip" @click.stop="$emit('enter-select', msg.id)">
                  {{ t('chat.selectMessages') }}
                </button>
                <button
                  v-if="msg.direction === 'out'"
                  type="button"
                  class="action-chip danger"
                  @click.stop="$emit('revoke', msg)"
                >
                  {{ t('chat.revoke') }}
                </button>
                <button
                  type="button"
                  class="action-chip"
                  @click.stop="$emit('delete-local', msg)"
                >
                  {{ t('chat.deleteLocal') }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>

    <!-- 消息右键菜单 -->
    <div
      v-if="ctxMenu.visible && ctxMenu.msg"
      class="context-menu"
      :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }"
      @click.stop
    >
      <div class="ctx-reactions">
        <button
          v-for="emoji in PRESET_REACTION_EMOJIS"
          :key="emoji"
          type="button"
          class="ctx-react-btn"
          @click="runReaction(emoji)"
        >
          {{ emoji }}
        </button>
      </div>
      <button type="button" class="ctx-item" @click="runCtx('reply')">{{ t('chat.replyFull') }}</button>
      <button v-if="canEditMessage(ctxMenu.msg)" type="button" class="ctx-item" @click="runCtx('edit')">
        {{ t('chat.editFull') }}
      </button>
      <button v-if="ctxMenu.msg.contentType === 'text'" type="button" class="ctx-item" @click="runCtx('copy')">
        {{ t('chat.copyFull') }}
      </button>
      <button v-if="canForwardMessage(ctxMenu.msg)" type="button" class="ctx-item" @click="runCtx('forward')">
        {{ t('chat.forwardFull') }}
      </button>
      <button type="button" class="ctx-item" @click="runCtx('select')">{{ t('chat.selectMessages') }}</button>
      <button
        v-if="ctxMenu.msg.direction === 'out'"
        type="button"
        class="ctx-item danger"
        @click="runCtx('revoke')"
      >
        {{ t('chat.revokeFull') }}
      </button>
      <button type="button" class="ctx-item" @click="runCtx('delete')">{{ t('chat.deleteLocalFull') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import MediaMessageBubble from '@/components/MediaMessageBubble.vue';
import { formatBurnRemaining } from '@/composables/useBurnTimer';
import type { LocalConversation } from '@/types/contact';
import { PRESET_REACTION_EMOJIS, type LocalMessage } from '@/types/message';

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
}>();

const emit = defineEmits<{
  (e: 'load-older'): void;
  (e: 'jump-to-message', msgId: string): void;
  (e: 'open-lightbox', payload: { url: string; fileName: string; viewOnce: boolean; message: LocalMessage }): void;
  (e: 'retry', msg: LocalMessage): void;
  (e: 'reply', msg: LocalMessage): void;
  (e: 'edit', msg: LocalMessage): void;
  (e: 'copy', msg: LocalMessage): void;
  (e: 'forward', msg: LocalMessage): void;
  (e: 'revoke', msg: LocalMessage): void;
  (e: 'delete-local', msg: LocalMessage): void;
  (e: 'toggle-reaction', payload: { message: LocalMessage; emoji: string }): void;
  (e: 'enter-select', msgId: string): void;
  (e: 'toggle-select', msgId: string): void;
}>();

const { t } = useI18n();
const listRef = ref<HTMLElement | null>(null);
const messageEls = new Map<string, HTMLElement>();

const ctxMenu = reactive<{
  visible: boolean;
  x: number;
  y: number;
  msg: LocalMessage | null;
}>({
  visible: false,
  x: 0,
  y: 0,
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
    msg.contentType === 'file' ||
    msg.contentType === 'audio'
  );
}

function isSelectableMessage(msg: LocalMessage): boolean {
  return msg.contentType !== 'system' && msg.status !== 'revoked';
}

function reactionEntries(msg: LocalMessage): Array<[string, number[]]> {
  return Object.entries(msg.reactions ?? {}).filter(([, users]) => Array.isArray(users) && users.length > 0);
}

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
  return props.conversation.peerNickname || props.conversation.peerUsername || t('chat.peerLabel');
}

function getQuotedSnippet(replyId: string): string {
  const target = props.messages.find((m) => m.id === replyId);
  if (!target) return t('chat.origMsgDeleted');
  if (target.status === 'revoked') return t('chat.origMsgRevoked');
  return target.plaintextPayload.text.slice(0, 60) || target.plaintextPayload.media?.name || '';
}

function handleScroll(): void {
  const el = listRef.value;
  if (!el || !props.hasMoreHistory || props.loadingOlder) return;
  if (el.scrollTop <= 48) {
    emit('load-older');
  }
}

function handleRowClick(msg: LocalMessage): void {
  if (props.selectionMode && isSelectableMessage(msg)) {
    emit('toggle-select', msg.id);
  }
}

function openContextMenu(event: MouseEvent, msg: LocalMessage): void {
  if (props.selectionMode) return;
  ctxMenu.visible = true;
  ctxMenu.x = Math.min(event.clientX, window.innerWidth - 200);
  ctxMenu.y = Math.min(event.clientY, window.innerHeight - 260);
  ctxMenu.msg = msg;
}

function closeContextMenu(): void {
  ctxMenu.visible = false;
  ctxMenu.msg = null;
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
  else if (action === 'select') emit('enter-select', msg.id);
  else if (action === 'revoke') emit('revoke', msg);
  else if (action === 'delete') emit('delete-local', msg);
}

function scrollToBottom(): void {
  void nextTick(() => {
    const el = listRef.value;
    if (el) el.scrollTop = el.scrollHeight;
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
});

onBeforeUnmount(() => {
  window.removeEventListener('click', closeContextMenu);
});

defineExpose({
  scrollToBottom,
  scrollToMessage,
  hasMessageEl,
  preserveScrollAround,
  closeContextMenu
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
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
  display: flex;
  justify-content: center;
  margin: 6px 0 4px;
}

.date-pill {
  font-size: 11.5px;
  color: @text-secondary;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  padding: 3px 12px;
  border-radius: 999px;
}

.msg-row {
  display: flex;
  flex-direction: column;
  transition: background-color 0.25s ease;
  border-radius: @radius-sm;
  padding: 2px 6px;

  &.is-out {
    align-items: flex-end;
  }

  &.is-in {
    align-items: flex-start;
  }

  &.is-highlighted {
    background-color: rgba(250, 204, 21, 0.26);
  }

  &.is-selectable {
    cursor: pointer;
  }

  &.is-selected {
    background-color: rgba(43, 130, 230, 0.12);
  }
}

.msg-line {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  max-width: 100%;
}

.is-out .msg-line {
  flex-direction: row-reverse;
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

  &.checked {
    border-color: @accent-color;
    background-color: @accent-color;
  }
}

.system-warning-pill {
  align-self: center;
  max-width: 82%;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  padding: 5px 14px;
  border-radius: 999px;
  text-align: center;
  margin: 4px 0;
}

.revoked-pill {
  align-self: center;
  font-size: 12px;
  color: @text-muted;
  background-color: @bg-subtle;
  padding: 4px 12px;
  border-radius: 999px;
  margin: 2px 0;
}

.bubble-wrap {
  max-width: min(70vw, 540px);
  display: flex;
  flex-direction: column;
  gap: 4px;

  &:hover .hover-actions {
    opacity: 1;
    pointer-events: auto;
  }
}

.is-out .bubble-wrap {
  align-items: flex-end;
}

.msg-bubble {
  padding: 8px 12px 7px;
  border-radius: 16px;
  border-bottom-left-radius: 4px;
  background-color: @bubble-in-bg;
  box-shadow: @bubble-shadow;
  color: @text-primary;
  word-break: break-word;
  min-width: 72px;
}

.is-out .msg-bubble {
  background-color: @bubble-out-bg;
  border-bottom-left-radius: 16px;
  border-bottom-right-radius: 4px;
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
  font-size: 14.5px;
  line-height: 1.5;
  white-space: pre-wrap;
}

.msg-meta {
  margin-top: 3px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  font-size: 11px;
  line-height: 1;
  color: @text-muted;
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
  color: @burn-color;
  background-color: @burn-bg;
  padding: 2px 6px;
  border-radius: 999px;

  &.armed {
    color: @danger-color;
    background-color: rgba(220, 38, 38, 0.14);
    font-weight: 600;
  }
}

.msg-status {
  display: inline-flex;
  align-items: center;
  color: @text-muted;

  &.st-read {
    color: @accent-color;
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
  transition: border-color 0.14s ease, background-color 0.14s ease;

  &.mine {
    border-color: @accent-color;
    background-color: @bg-active;
  }
}

.reaction-count {
  font-size: 11px;
  font-weight: 600;
  color: @text-secondary;
}

.hover-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.quick-react-strip {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 1px 4px;
  border-radius: 999px;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
}

.quick-react-btn {
  border: none;
  background: transparent;
  font-size: 13px;
  padding: 2px 3px;
  border-radius: 50%;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
    transform: scale(1.15);
  }
}

.action-chip {
  border: none;
  background-color: @bg-surface;
  box-shadow: @bubble-shadow;
  color: @text-secondary;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 999px;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &.danger:hover {
    color: @danger-color;
  }
}

.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 184px;
  background-color: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @radius-md;
  padding: 6px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
  display: flex;
  flex-direction: column;
}

.ctx-reactions {
  display: flex;
  justify-content: space-between;
  padding: 2px 4px 6px;
  margin-bottom: 4px;
  border-bottom: 1px solid @border-subtle;
}

.ctx-react-btn {
  border: none;
  background: transparent;
  font-size: 16px;
  padding: 3px;
  border-radius: 6px;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
    transform: scale(1.15);
  }
}

.ctx-item {
  border: none;
  background: transparent;
  text-align: left;
  padding: 7px 10px;
  font-size: 13px;
  color: @text-primary;
  border-radius: @radius-sm;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
  }

  &.danger {
    color: @danger-color;
  }
}

@media (max-width: 767px) {
  .message-list {
    padding: 12px 12px 8px;
  }

  .bubble-wrap {
    max-width: 84vw;
  }

  .hover-actions {
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
