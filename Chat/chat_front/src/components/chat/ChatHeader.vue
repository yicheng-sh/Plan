<template>
  <header class="chat-header">
    <div class="header-left">
      <button
        type="button"
        class="icon-btn mobile-back-btn"
        :aria-label="t('chat.backToChats')"
        @click="$emit('back')"
      >
        <ChatIcon name="arrow-left" :size="20" />
      </button>
      <Transition name="peer-head-fade" mode="out-in">
        <div
          :key="conversation.peerId"
          class="peer-identity"
          role="button"
          tabindex="0"
          data-testid="header-peer-profile-trigger"
          :title="isSavedMessages ? t('safety.tabMedia') : t('safety.title')"
          @click="$emit('open-safety')"
          @keydown.enter.prevent="$emit('open-safety')"
        >
          <UserAvatar
            :src="conversation.peerAvatar"
            :name="conversation.remark || conversation.peerNickname || conversation.peerUsername || peerInitial"
            :seed="conversation.peerId"
            :size="40"
            :online="!isSavedMessages && isPeerOnline"
            :saved="Boolean(isSavedMessages)"
          />
          <div class="peer-meta">
            <div class="peer-name-row">
              <span class="peer-name">
                {{
                  isSavedMessages
                    ? t('savedMessages.title')
                    : (conversation.remark || conversation.peerNickname || conversation.peerUsername)
                }}
              </span>
              <button
                v-if="!isSavedMessages"
                type="button"
                class="trust-badge-btn"
                :class="{ verified: Boolean(conversation.safetyVerifiedDigits) }"
                data-testid="header-trust-badge"
                :title="conversation.safetyVerifiedDigits ? t('chat.verifiedTooltip') : t('chat.unverifiedTooltip')"
                :aria-label="conversation.safetyVerifiedDigits ? t('chat.verifiedTooltip') : t('chat.unverifiedTooltip')"
                @click.stop="$emit('open-safety')"
              >
                <ChatIcon
                  :name="conversation.safetyVerifiedDigits ? 'shield-verified' : 'shield-e2ee'"
                  :size="15"
                  :stroke-width="1.9"
                />
              </button>
            </div>
            <div class="peer-status" :class="{ typing: !isSavedMessages && isPeerTyping, online: !isSavedMessages && isPeerOnline }">
              {{ isSavedMessages ? t('savedMessages.subtitle') : statusSubtitle }}
            </div>
          </div>
        </div>
      </Transition>
    </div>

    <div class="header-actions">
      <template v-if="!isSavedMessages && !blocked">
        <button
          type="button"
          class="icon-btn"
          data-testid="start-audio-call-btn"
          :disabled="callBusy"
          :aria-label="t('call.audioCallBtn')"
          :title="callBusy ? t('call.busyTip') : t('call.audioCallBtn')"
          @click="$emit('start-call', 'audio')"
        >
          <ChatIcon name="phone" :size="19" />
        </button>
        <button
          type="button"
          class="icon-btn"
          data-testid="start-video-call-btn"
          :disabled="callBusy"
          :aria-label="t('call.videoCallBtn')"
          :title="callBusy ? t('call.busyTip') : t('call.videoCallBtn')"
          @click="$emit('start-call', 'video')"
        >
          <ChatIcon name="video" :size="19" />
        </button>
        <span class="header-divider" aria-hidden="true" />
      </template>

      <el-dropdown trigger="click" @command="(s: number) => $emit('burn-select', s)">
        <button
          type="button"
          class="icon-btn burn-trigger-btn"
          :class="{ active: conversation.burnTtlSeconds > 0 }"
          data-testid="burn-header-btn"
          :aria-label="t('chat.burnBtn')"
          :title="
            conversation.burnTtlSeconds > 0
              ? `${t('chat.burnBtn')}: ${burnShortLabel(conversation.burnTtlSeconds)}`
              : t('chat.burnBtn')
          "
        >
          <ChatIcon name="flame" :size="20" />
          <span v-if="conversation.burnTtlSeconds > 0" class="burn-badge">
            {{ formatBurnCompact(conversation.burnTtlSeconds) }}
          </span>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item
              v-for="opt in BURN_DURATION_OPTIONS"
              :key="opt.seconds"
              :command="opt.seconds"
              :class="{ 'is-active-burn': conversation.burnTtlSeconds === opt.seconds }"
            >
              <span class="burn-menu-row">
                <span>{{ burnOptionLabel(opt.seconds) }}</span>
                <span v-if="opt.seconds === DEFAULT_QUICK_BURN_SECONDS" class="burn-default-tag">
                  {{ t('burn.defaultTag') }}
                </span>
              </span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>

      <el-dropdown trigger="click" @command="(cmd: string) => $emit('more-command', cmd)">
        <button
          type="button"
          class="icon-btn"
          data-testid="more-menu-btn"
          :aria-label="t('chat.moreActions')"
          :title="t('chat.moreActions')"
        >
          <ChatIcon name="more-vertical" :size="20" />
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="search">
              <span class="dropdown-item-row">
                <ChatIcon name="search" :size="15" />
                <span>{{ t('chat.searchInChat') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item v-if="!isSavedMessages" command="pin">
              <span class="dropdown-item-row">
                <ChatIcon name="pin" :size="15" />
                <span>{{ conversation.pinned ? t('chat.unpinShort') : t('chat.pinShort') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item v-if="!isSavedMessages" command="mute">
              <span class="dropdown-item-row">
                <ChatIcon name="bell-off" :size="15" />
                <span>{{ conversation.muted ? t('chat.unmuteShort') : t('chat.muteShort') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="safety">
              <span class="dropdown-item-row">
                <ChatIcon :name="isSavedMessages ? 'image' : 'shield-e2ee'" :size="15" />
                <span>{{ isSavedMessages ? t('safety.tabMedia') : t('chat.sharedMediaBtn') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item command="clear_history">
              <span class="dropdown-item-row">
                <ChatIcon name="trash" :size="15" />
                <span>{{ t('chat.clearHistoryShort') }}</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item v-if="!isSavedMessages" divided command="block">
              <span class="dropdown-item-row" :class="{ 'is-danger': !blocked }">
                <ChatIcon name="ban" :size="15" />
                <span>{{ blocked ? t('chat.unblockShort') : t('chat.blockShort') }}</span>
              </span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </header>

  <Transition name="bar-slide">
    <div v-if="inChatSearchOpen" class="inchat-search-bar">
      <div class="inchat-search-inner">
        <div class="inchat-search-capsule">
          <ChatIcon name="search" :size="15" class="inchat-search-icon" />
          <input
            ref="searchInputRef"
            :value="inChatSearchQuery"
            type="text"
            class="inchat-search-input"
            data-testid="inchat-search-input"
            :placeholder="t('chat.searchInChatPlaceholder')"
            @input="$emit('update:inChatSearchQuery', ($event.target as HTMLInputElement).value)"
            @keydown.enter="onSearchEnter"
            @keydown.esc.prevent="$emit('close-search')"
          >
          <span v-if="inChatSearchQuery.trim()" class="inchat-search-count">
            {{
              inChatMatchCount > 0
                ? `${inChatMatchIndex + 1} / ${inChatMatchCount}`
                : t('chat.searchNoMatch')
            }}
          </span>
        </div>
        <button
          type="button"
          class="icon-btn-sm"
          :disabled="inChatMatchCount === 0"
          :aria-label="t('chat.searchPrevMatch')"
          @click="$emit('step-search', -1)"
        >
          <ChatIcon name="chevron-up" :size="16" />
        </button>
        <button
          type="button"
          class="icon-btn-sm"
          :disabled="inChatMatchCount === 0"
          :aria-label="t('chat.searchNextMatch')"
          @click="$emit('step-search', 1)"
        >
          <ChatIcon name="chevron-down" :size="16" />
        </button>
        <button
          type="button"
          class="icon-btn-sm"
          :aria-label="t('common.close')"
          @click="$emit('close-search')"
        >
          <ChatIcon name="x" :size="16" />
        </button>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import {
  BURN_DURATION_OPTIONS,
  DEFAULT_QUICK_BURN_SECONDS,
  formatBurnCompact,
  formatBurnDuration
} from '@/composables/useBurnTimer';
import type { LocalConversation } from '@/types/contact';

defineProps<{
  conversation: LocalConversation;
  peerInitial: string;
  statusSubtitle: string;
  isPeerTyping: boolean;
  isPeerOnline: boolean;
  blocked: boolean;
  isSavedMessages?: boolean;
  callBusy?: boolean;
  inChatSearchOpen: boolean;
  inChatSearchQuery: string;
  inChatMatchCount: number;
  inChatMatchIndex: number;
}>();

const emit = defineEmits<{
  (e: 'back'): void;
  (e: 'burn-select', seconds: number): void;
  (e: 'more-command', command: string): void;
  (e: 'open-safety'): void;
  (e: 'start-call', mediaKind: 'audio' | 'video'): void;
  (e: 'update:inChatSearchQuery', val: string): void;
  (e: 'step-search', delta: number): void;
  (e: 'close-search'): void;
}>();

const { t } = useI18n();
const searchInputRef = ref<HTMLInputElement | null>(null);

function burnOptionLabel(seconds: number): string {
  switch (seconds) {
    case 0:
      return t('burn.off');
    case 3:
      return t('burn.s3');
    case 5:
      return t('burn.s5');
    case 10:
      return t('burn.s10');
    case 30:
      return t('burn.s30');
    case 60:
      return t('burn.m1');
    case 3600:
      return t('burn.h1');
    case 86400:
      return t('burn.h24');
    default:
      return formatBurnDuration(seconds);
  }
}

function burnShortLabel(seconds: number): string {
  switch (seconds) {
    case 0:
      return t('burn.offShort');
    case 3:
      return t('burn.s3Short');
    case 5:
      return t('burn.s5Short');
    case 10:
      return t('burn.s10Short');
    case 30:
      return t('burn.s30Short');
    case 60:
      return t('burn.m1Short');
    case 3600:
      return t('burn.h1Short');
    case 86400:
      return t('burn.h24Short');
    default:
      return formatBurnDuration(seconds);
  }
}

function onSearchEnter(event: KeyboardEvent): void {
  if (event.isComposing || event.key === 'Process' || event.keyCode === 229) {
    return;
  }
  event.preventDefault();
  emit('step-search', 1);
}

function focusSearchInput(): void {
  searchInputRef.value?.focus();
}

defineExpose({ focusSearchInput });
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.chat-header {
  min-height: calc(62px + env(safe-area-inset-top));
  padding: env(safe-area-inset-top) 18px 0;
  background: @glass-bg;
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  border-bottom: 1px solid @border-color;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.peer-identity {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  padding: 4px 8px 4px 4px;
  margin-left: -4px;
  border-radius: @radius-md;
  cursor: pointer;
  transition: background-color @dur-fast ease, transform @dur-fast @ease-spring;

  &:hover {
    background-color: @bg-hover;

    .peer-name {
      color: @accent-color;
    }
  }

  &:active {
    transform: scale(0.99);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }
}

.peer-head-fade-enter-active {
  transition:
    opacity 140ms @ease-out-expo,
    transform 140ms @ease-out-expo;
}

.peer-head-fade-leave-active {
  transition: opacity 90ms ease;
}

.peer-head-fade-enter-from {
  opacity: 0;
  transform: translateY(3px);
}

.peer-head-fade-leave-to {
  opacity: 0;
}

.icon-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 36px;
  height: 36px;
  padding: 0 8px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: @text-secondary;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.36;
    cursor: not-allowed;
    pointer-events: none;
  }
}

.icon-btn-sm {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: @text-muted;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
    color: @text-primary;
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.mobile-back-btn {
  display: none;
  padding: 0;
  width: 36px;
}

.peer-meta {
  min-width: 0;
}

.peer-name-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.peer-name {
  font-size: 15px;
  font-weight: 600;
  color: @text-primary;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trust-badge-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid rgba(16, 185, 129, 0.24);
  border-radius: 50%;
  background-color: @verified-bg;
  color: @verified-color;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s @ease-spring;

  &:hover {
    transform: scale(1.08);
    box-shadow: 0 0 0 3px @verified-bg;
  }

  &:focus-visible {
    outline: 2px solid @verified-color;
    outline-offset: 2px;
  }

  &.verified {
    border-color: transparent;
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(5, 150, 105, 0.26));
    color: @verified-color;
    box-shadow: 0 2px 10px @verified-glow;

    &:hover {
      transform: scale(1.1);
      box-shadow: 0 4px 14px @verified-glow;
    }
  }
}

.peer-status {
  margin-top: 2px;
  font-size: 12px;
  color: @text-muted;
  line-height: 1.2;

  &.online,
  &.typing {
    color: @accent-color;
    font-weight: 500;
  }
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.header-divider {
  width: 1px;
  height: 18px;
  background: @border-color;
  margin: 0 2px;
  flex-shrink: 0;
}

.burn-trigger-btn.active {
  color: @burn-color;
  background-color: @burn-bg;
  padding: 0 10px;
}

.burn-badge {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.burn-menu-row {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 124px;
}

.burn-default-tag {
  font-size: 11px;
  color: @burn-color;
  background-color: @burn-bg;
  padding: 1px 6px;
  border-radius: 999px;
}

.dropdown-item-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;

  &.is-danger {
    color: @danger-color;
  }
}

.inchat-search-bar {
  display: flex;
  justify-content: center;
  padding: 8px 24px;
  background-color: @bg-surface;
  border-bottom: 1px solid @border-color;
  flex-shrink: 0;
}

.inchat-search-inner {
  width: 100%;
  max-width: 820px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.inchat-search-capsule {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  border-radius: 999px;
  padding: 5px 12px;
  transition:
    border-color @dur-fast ease,
    background-color @dur-fast ease,
    box-shadow @dur-fast ease;

  &:focus-within {
    border-color: @accent-color;
    background-color: @bg-surface;
    box-shadow: 0 0 0 3px @accent-soft;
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
  max-height: 60px;
}

.bar-slide-enter-from,
.bar-slide-leave-to {
  max-height: 0;
  opacity: 0;
  transform: translateY(-6px);
  padding-top: 0;
  padding-bottom: 0;
}

.inchat-search-icon {
  color: @text-muted;
}

.inchat-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: @text-primary;
  outline: none;

  &::placeholder {
    color: @text-muted;
  }
}

.inchat-search-count {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: @text-muted;
  white-space: nowrap;
}

@media (max-width: 767px) {
  .mobile-back-btn {
    display: inline-flex;
  }

  .chat-header {
    padding: env(safe-area-inset-top) 10px 0;
  }

  .inchat-search-bar {
    padding: 8px 12px;
  }
}

@media (max-width: 640px) {
  .header-actions {
    gap: 2px;
  }

  .icon-btn {
    min-width: 34px;
    height: 34px;
    padding: 0 6px;
  }
}

@media (max-width: 420px) {
  .chat-header {
    padding: env(safe-area-inset-top) 6px 0;
    gap: 4px;
  }

  .header-left {
    gap: 2px;
  }

  .peer-identity {
    gap: 8px;
  }

  .header-actions {
    gap: 1px;
  }

  .icon-btn {
    min-width: 31px;
    height: 32px;
    padding: 0 4px;
  }

  .burn-trigger-btn.active {
    padding: 0 7px;
  }

  .header-divider {
    display: none;
  }

  .peer-name {
    font-size: 14px;
  }
}

@media (pointer: coarse) {
  .icon-btn::after {
    content: '';
    position: absolute;
    inset: -6px -3px;
  }

  .icon-btn-sm::after,
  .trust-badge-btn::after {
    content: '';
    position: absolute;
    inset: -9px;
  }
}
</style>
