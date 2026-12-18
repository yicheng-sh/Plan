<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('chat.forwardTitle')"
    width="400px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div class="contact-list">
      <button
        v-if="savedContactTarget"
        type="button"
        class="contact-row saved-row"
        data-testid="forward-saved-messages-row"
        @click="$emit('select', savedContactTarget)"
      >
        <span class="avatar saved-avatar">
          <ChatIcon name="bookmark" :size="16" />
        </span>
        <span class="meta">
          <span class="name">{{ t('savedMessages.title') }}</span>
          <span class="handle">{{ t('savedMessages.subtitle') }}</span>
        </span>
        <span class="row-arrow">
          <ChatIcon name="forward" :size="15" />
        </span>
      </button>

      <div v-if="forwardableContacts.length === 0 && !savedContactTarget" class="empty-tip">
        {{ t('chat.forwardEmpty') }}
      </div>

      <button
        v-for="contact in forwardableContacts"
        :key="contact.peer_id"
        type="button"
        class="contact-row"
        @click="$emit('select', contact)"
      >
        <span class="avatar">{{ (contact.nickname || contact.username).slice(0, 1).toUpperCase() }}</span>
        <span class="meta">
          <span class="name">{{ contact.nickname }}</span>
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
import { computed } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import type { UserProfile } from '@/types/auth';
import { CONTACT_STATUS_NORMAL, type ContactItem } from '@/types/contact';

defineProps<{
  modelValue: boolean;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'select', contact: ContactItem): void;
}>();

const { t } = useI18n();
const store = useStore();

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
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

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

  &.saved-row {
    background-color: @accent-soft;
    border-color: rgba(43, 130, 230, 0.16);
    margin-bottom: 4px;
  }
}

.avatar {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: linear-gradient(135deg, #2b82e6 0%, #4f46e5 100%);
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  &.saved-avatar {
    background: linear-gradient(135deg, #2b82e6 0%, #3b82f6 55%, #6366f1 100%);
    box-shadow: 0 3px 10px rgba(43, 130, 230, 0.25);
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
