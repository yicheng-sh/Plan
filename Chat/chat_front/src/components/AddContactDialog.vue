<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('addContact.title')"
    width="430px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetState"
  >
    <p class="search-tip">{{ t('addContact.tip') }}</p>

    <div class="search-row">
      <el-input
        v-model="usernameInput"
        :placeholder="t('addContact.placeholder')"
        clearable
        @keyup.enter="handleSearch"
      />
      <el-button type="primary" :loading="searching" @click="handleSearch">
        {{ t('common.search') }}
      </el-button>
    </div>

    <div v-if="errorMsg" class="result-notice">
      {{ errorMsg }}
    </div>

    <div v-if="foundUser" class="found-card">
      <div class="found-avatar">{{ avatarInitial }}</div>
      <div class="found-meta">
        <div class="found-name">{{ foundUser.nickname }}</div>
        <div class="found-username">@{{ foundUser.username }}</div>
        <div v-if="foundUser.bio" class="found-bio">{{ foundUser.bio }}</div>
      </div>
      <el-button
        v-if="!isSelf"
        type="primary"
        size="small"
        :loading="adding"
        @click="handleAddContact"
      >
        {{ alreadyContact ? t('addContact.sendMessage') : t('addContact.addAndChat') }}
      </el-button>
      <span v-else class="self-tag">{{ t('addContact.selfTag') }}</span>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { searchUserByExactUsername } from '@/api/contact';
import { extractApiErrorMessage } from '@/api/http';
import type { UserProfile } from '@/types/auth';
import type { ContactItem, PublicUserSummary } from '@/types/contact';
import { logger } from '@/utils/logger';

defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'added', contact: ContactItem): void;
}>();

const { t } = useI18n();
const store = useStore();
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

const usernameInput = ref('');
const searching = ref(false);
const adding = ref(false);
const errorMsg = ref('');
const foundUser = ref<PublicUserSummary | null>(null);

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);
const isSelf = computed(() => Boolean(foundUser.value && currentUser.value?.id === foundUser.value.id));
const alreadyContact = computed(() => {
  if (!foundUser.value) return false;
  const contacts = store.state.contacts as ContactItem[];
  return contacts.some((c) => c.peer_id === foundUser.value?.id);
});
const avatarInitial = computed(() => {
  const src = foundUser.value?.nickname || foundUser.value?.username || '?';
  return src.slice(0, 1).toUpperCase();
});

function resetState(): void {
  usernameInput.value = '';
  errorMsg.value = '';
  foundUser.value = null;
}

async function handleSearch(): Promise<void> {
  errorMsg.value = '';
  foundUser.value = null;
  const exact = usernameInput.value.trim();
  if (!USERNAME_PATTERN.test(exact)) {
    errorMsg.value = t('addContact.invalidUsername');
    return;
  }

  searching.value = true;
  try {
    foundUser.value = await searchUserByExactUsername(exact);
    logger.info('contact', 'search_user', '精确搜索用户成功', { peer_id: foundUser.value.id });
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('addContact.notFound'));
    logger.warn('contact', 'search_user', '精确搜索用户未命中或失败', { username: exact }, err);
  } finally {
    searching.value = false;
  }
}

async function handleAddContact(): Promise<void> {
  if (!foundUser.value) return;
  adding.value = true;
  try {
    const contact = (await store.dispatch('addContactAndOpen', {
      peer_id: foundUser.value.id
    })) as ContactItem;
    ElMessage.success(t('addContact.addedSuccess', { name: contact.nickname }));
    emit('added', contact);
    emit('update:modelValue', false);
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('addContact.addFailed')));
    logger.warn('contact', 'add_contact', '添加联系人失败', { peer_id: foundUser.value.id }, err);
  } finally {
    adding.value = false;
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.search-tip {
  margin: 0 0 14px;
  font-size: 12.5px;
  color: @text-secondary;
  line-height: 1.55;
}

.search-row {
  display: flex;
  gap: 8px;
}

.result-notice {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: @radius-md;
  background-color: @burn-bg;
  color: @burn-color;
  font-size: 12.5px;
  font-weight: 500;
}

.found-card {
  margin-top: 16px;
  padding: 14px 16px;
  border: 1px solid @glass-border;
  border-radius: @radius-lg;
  background: linear-gradient(135deg, @bg-surface 0%, @bg-subtle 100%);
  box-shadow: @bubble-shadow;
  display: flex;
  align-items: center;
  gap: 12px;
}

.found-avatar {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: linear-gradient(135deg, #2b82e6 0%, #10b981 100%);
  color: #ffffff;
  font-size: 16px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(43, 130, 230, 0.24);
}

.found-meta {
  flex: 1;
  min-width: 0;
}

.found-name {
  font-size: 14.5px;
  font-weight: 700;
  color: @text-primary;
}

.found-username {
  margin-top: 1px;
  font-size: 12px;
  color: @text-secondary;
}

.found-bio {
  margin-top: 4px;
  font-size: 12px;
  color: @text-muted;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.self-tag {
  font-size: 12px;
  font-weight: 600;
  color: @text-muted;
  padding: 4px 10px;
  border-radius: 999px;
  background-color: @bg-subtle;
}
</style>
