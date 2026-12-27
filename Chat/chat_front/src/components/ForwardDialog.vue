<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('chat.forwardTitle')"
    width="400px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="filterQuery = ''"
  >
    <div class="forward-search-wrap">
      <div class="forward-search-capsule">
        <ChatIcon name="search" :size="15" class="forward-search-icon" />
        <input
          v-model="filterQuery"
          type="text"
          class="forward-search-input"
          data-testid="forward-search-input"
          :placeholder="t('sidebar.searchPlaceholder')"
          :aria-label="t('common.search')"
        >
        <button
          v-if="filterQuery"
          type="button"
          class="forward-search-clear"
          :aria-label="t('common.close')"
          @click="filterQuery = ''"
        >
          <ChatIcon name="x" :size="14" />
        </button>
      </div>
    </div>

    <div class="contact-list">
      <button
        v-if="showSavedRow && savedContactTarget"
        type="button"
        class="contact-row saved-row"
        data-testid="forward-saved-messages-row"
        @click="$emit('select', savedContactTarget)"
      >
        <UserAvatar :saved="true" :size="38" />
        <span class="meta">
          <span class="name">{{ t('savedMessages.title') }}</span>
          <span class="handle">{{ t('savedMessages.subtitle') }}</span>
        </span>
        <span class="row-arrow">
          <ChatIcon name="forward" :size="15" />
        </span>
      </button>

      <div v-if="filteredContacts.length === 0 && !showSavedRow" class="empty-tip">
        {{ filterQuery.trim() ? t('chat.searchNoMatch') : t('chat.forwardEmpty') }}
      </div>

      <button
        v-for="contact in filteredContacts"
        :key="contact.peer_id"
        type="button"
        class="contact-row"
        @click="$emit('select', contact)"
      >
        <UserAvatar
          :src="contact.avatar_url"
          :name="contactDisplayName(contact)"
          :seed="contact.peer_id"
          :size="38"
        />
        <span class="meta">
          <span class="name">{{ contactDisplayName(contact) }}</span>
          <span class="handle">@{{ contact.username }}</span>
        </span>
        <span class="row-arrow">
          <ChatIcon name="forward" :size="15" />
        </span>
      </button>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import type { UserProfile } from '@/types/auth';
import { CONTACT_STATUS_NORMAL, type ContactItem } from '@/types/contact';

const props = defineProps<{
  modelValue: boolean;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'select', contact: ContactItem): void;
}>();

const { t } = useI18n();
const store = useStore();
const filterQuery = ref('');

watch(
  () => props.modelValue,
  () => {
    filterQuery.value = '';
  }
);

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);

const savedContactTarget = computed<ContactItem | null>(() => {
  const me = currentUser.value;
  if (!me) return null;
  return {
    peer_id: me.id,
    username: me.username,
    nickname: t('savedMessages.title'),
    avatar_url: me.avatar_url || '',
    bio: '',
    status: CONTACT_STATUS_NORMAL,
    created_at: new Date().toISOString()
  };
});

const forwardableContacts = computed(() => {
  const list = store.state.contacts as ContactItem[];
  return list.filter((c) => c.status === CONTACT_STATUS_NORMAL);
});

const normalizedQuery = computed(() => filterQuery.value.trim().toLowerCase());

function contactDisplayName(contact: ContactItem): string {
  const getter = store.getters.peerRemark as ((id: number) => string) | undefined;
  const remark = typeof getter === 'function' ? getter(contact.peer_id) : '';
  return remark || contact.nickname || contact.username;
}

const filteredContacts = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return forwardableContacts.value;
  return forwardableContacts.value.filter(
    (c) =>
      contactDisplayName(c).toLowerCase().includes(q) ||
      c.nickname.toLowerCase().includes(q) ||
      c.username.toLowerCase().includes(q)
  );
});

const showSavedRow = computed(() => {
  if (!savedContactTarget.value) return false;
  const q = normalizedQuery.value;
  if (!q) return true;
  return (
    t('savedMessages.title').toLowerCase().includes(q) ||
    t('savedMessages.subtitle').toLowerCase().includes(q) ||
    savedContactTarget.value.username.toLowerCase().includes(q)
  );
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.forward-search-wrap {
  margin-bottom: 12px;
}

.forward-search-capsule {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 999px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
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

.forward-search-icon {
  color: @text-muted;
  flex-shrink: 0;
}

.forward-search-input {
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

.forward-search-clear {
  border: none;
  background: transparent;
  color: @text-muted;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border-radius: 50%;
  cursor: pointer;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }
}

.empty-tip {
  text-align: center;
  padding: 28px 0;
  font-size: 13px;
  color: @text-muted;
}

.contact-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 360px;
  overflow-y: auto;
}

.contact-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 14px;
  background-color: @bg-surface;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.12s @ease-spring;

  &:hover {
    background-color: @bg-subtle;
    border-color: @border-color;

    .row-arrow {
      color: @accent-color;
      transform: translateX(2px);
    }
  }

  &:active {
    transform: scale(0.985);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.saved-row {
    background-color: @accent-soft;
    border-color: rgba(43, 130, 230, 0.16);
    margin-bottom: 4px;
  }
}

.meta {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.name {
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.handle {
  margin-top: 1px;
  font-size: 12px;
  color: @text-muted;
}

.row-arrow {
  color: @text-muted;
  transition: color 0.14s ease, transform 0.16s @ease-spring;
}
</style>
