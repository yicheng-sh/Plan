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
        @keyup.enter="onSearchKeyup"
      />
      <el-button type="primary" :loading="searching" @click="handleSearch">
        {{ t('common.search') }}
      </el-button>
    </div>

    <Transition name="result-pop">
      <div v-if="errorMsg" class="result-notice">
        {{ errorMsg }}
      </div>
    </Transition>

    <Transition name="result-pop">
      <div v-if="foundUser" class="found-card-wrap">
        <div class="found-card">
          <UserAvatar
            :src="foundUser.avatar_url"
            :name="foundUser.nickname || foundUser.username"
            :seed="foundUser.id"
            :size="46"
          />
          <div class="found-meta">
            <div class="found-name">{{ foundUser.nickname }}</div>
            <div class="found-username">@{{ foundUser.username }}</div>
            <div v-if="foundUser.bio" class="found-bio">{{ foundUser.bio }}</div>
          </div>
          <el-button
            v-if="!isSelf"
            type="primary"
            size="small"
            data-testid="found-action-btn"
            :loading="adding"
            @click="handleAddContact"
          >
            {{ alreadyContact ? t('addContact.sendMessage') : t('addContact.sendRequest') }}
          </el-button>
          <span v-else class="self-tag">{{ t('addContact.selfTag') }}</span>
        </div>

        <el-input
          v-if="!isSelf && !alreadyContact"
          v-model="requestMessage"
          maxlength="120"
          show-word-limit
          class="request-note-input"
          data-testid="friend-request-note-input"
          :placeholder="t('addContact.requestMessagePlaceholder')"
          @keyup.enter="onNoteKeyup"
        />
      </div>
    </Transition>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import UserAvatar from '@/components/UserAvatar.vue';
import { searchUserByExactUsername } from '@/api/contact';
import { extractApiErrorMessage } from '@/api/http';
import type { UserProfile } from '@/types/auth';
import type {
  ContactItem,
  CreateFriendRequestResponse,
  PublicUserSummary
} from '@/types/contact';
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
const requestMessage = ref('');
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

function isImeKeyboardEvent(event: Event): boolean {
  const kb = event as KeyboardEvent;
  return Boolean(kb.isComposing || kb.key === 'Process' || kb.keyCode === 229);
}

function onSearchKeyup(event: Event): void {
  if (isImeKeyboardEvent(event) || searching.value) return;
  void handleSearch();
}

function onNoteKeyup(event: Event): void {
  if (isImeKeyboardEvent(event) || adding.value) return;
  void handleAddContact();
}

function resetState(): void {
  usernameInput.value = '';
  requestMessage.value = '';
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
    if (alreadyContact.value) {
      const contacts = store.state.contacts as ContactItem[];
      const existing = contacts.find((c) => c.peer_id === foundUser.value?.id);
      if (existing) {
        await store.dispatch('openConversationForContact', existing);
        emit('added', existing);
      }
      emit('update:modelValue', false);
      return;
    }

    const res = (await store.dispatch('sendFriendRequest', {
      to_user_id: foundUser.value.id,
      message: requestMessage.value.trim()
    })) as CreateFriendRequestResponse;

    if (res.auto_accepted && res.contact) {
      ElMessage.success(t('addContact.requestAutoAccepted'));
      emit('added', res.contact);
    } else {
      ElMessage.success(
        t('addContact.requestSentSuccess', {
          name: foundUser.value.nickname || foundUser.value.username
        })
      );
    }
    emit('update:modelValue', false);
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('addContact.addFailed')));
    logger.warn('contact', 'send_friend_request', '发送好友申请失败', { peer_id: foundUser.value.id }, err);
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
  align-items: center;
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

.found-card-wrap {
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.found-card {
  padding: 14px 16px;
  border: 1px solid @glass-border;
  border-radius: @radius-lg;
  background: linear-gradient(135deg, @bg-surface 0%, @bg-subtle 100%);
  box-shadow: @bubble-shadow;
  display: flex;
  align-items: center;
  gap: 12px;
}

.request-note-input {
  width: 100%;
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

@media (max-width: 480px) {
  .found-card {
    flex-wrap: wrap;
  }

  .found-card > .el-button,
  .found-card > .self-tag {
    margin-left: auto;
  }
}

.result-pop-enter-active {
  transition:
    opacity @dur-base @ease-out-expo,
    transform @dur-base @ease-out-expo;
}

.result-pop-leave-active {
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.result-pop-enter-from,
.result-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.985);
}
</style>
