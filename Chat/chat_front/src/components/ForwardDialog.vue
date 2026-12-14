<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('chat.forwardTitle')"
    width="380px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div v-if="forwardableContacts.length === 0" class="empty-tip">
      {{ t('chat.forwardEmpty') }}
    </div>

    <div v-else class="contact-list">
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
      </button>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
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

const forwardableContacts = computed(() => {
  const list = store.state.contacts as ContactItem[];
  return list.filter((c) => c.status === CONTACT_STATUS_NORMAL);
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.empty-tip {
  text-align: center;
  padding: 20px 0;
  font-size: 13px;
  color: @text-muted;
}

.contact-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 320px;
  overflow-y: auto;
}

.contact-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  background-color: @bg-surface;
  cursor: pointer;
  text-align: left;

  &:hover {
    background-color: @bg-subtle;
  }
}

.avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background-color: #334155;
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.name {
  font-size: 14px;
  font-weight: 500;
  color: @text-primary;
}

.handle {
  font-size: 12px;
  color: @text-muted;
}
</style>
