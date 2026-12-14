<template>
  <el-drawer
    :model-value="modelValue"
    :title="t('safety.title')"
    size="360px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div v-if="conversation" class="drawer-content">
      <div class="peer-card">
        <div class="peer-avatar">{{ peerInitial }}</div>
        <div>
          <div class="peer-name">{{ conversation.peerNickname || conversation.peerUsername }}</div>
          <div class="peer-handle">@{{ conversation.peerUsername }}</div>
        </div>
      </div>

      <div class="e2ee-badge">
        <strong>{{ t('safety.e2eeEnabled') }}</strong>
        <p>{{ t('safety.e2eeDesc') }}</p>
      </div>

      <section class="safety-section">
        <div class="section-header">
          <span>{{ t('safety.safetyNumberLabel') }}</span>
          <el-button v-if="safetyInfo" link type="primary" size="small" @click="copyDigits">
            {{ t('safety.copyDigits') }}
          </el-button>
        </div>

        <div v-if="loading" class="loading-box">{{ t('safety.computing') }}</div>

        <el-alert
          v-else-if="errorMsg"
          :title="errorMsg"
          type="warning"
          :closable="false"
          show-icon
        />

        <template v-else-if="safetyInfo">
          <div class="qr-wrap">
            <img :src="safetyInfo.qrDataUrl" :alt="t('safety.safetyNumberLabel')" class="qr-img">
          </div>

          <div class="digits-grid" :aria-label="t('safety.safetyNumberLabel')">
            <span v-for="(grp, idx) in safetyInfo.groups" :key="idx" class="digit-group">
              {{ grp }}
            </span>
          </div>

          <p class="verify-tip">{{ t('safety.verifyTip') }}</p>
        </template>
      </section>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { getActiveSignalProvider } from '@/crypto/index';
import { extractApiErrorMessage } from '@/api/http';
import type { LocalConversation } from '@/types/contact';
import type { SafetyNumberInfo } from '@/types/crypto';
import { logger } from '@/utils/logger';

const props = defineProps<{
  modelValue: boolean;
  conversation: LocalConversation | null;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { t } = useI18n();
const loading = ref(false);
const errorMsg = ref('');
const safetyInfo = ref<SafetyNumberInfo | null>(null);

const peerInitial = computed(() => {
  const src = props.conversation?.peerNickname || props.conversation?.peerUsername || '?';
  return src.slice(0, 1).toUpperCase();
});

async function loadSafetyNumber(): Promise<void> {
  if (!props.modelValue || !props.conversation) return;
  loading.value = true;
  errorMsg.value = '';
  safetyInfo.value = null;

  try {
    const provider = getActiveSignalProvider();
    if (!provider) {
      throw new Error(t('safety.cryptoNotReady'));
    }
    safetyInfo.value = await provider.getSafetyNumber(props.conversation.peerId);
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('safety.loadFailed'));
    logger.warn(
      'safety_number',
      'compute',
      '获取安全码失败',
      { peer_id: props.conversation.peerId },
      err
    );
  } finally {
    loading.value = false;
  }
}

async function copyDigits(): Promise<void> {
  if (!safetyInfo.value) return;
  try {
    await navigator.clipboard.writeText(safetyInfo.value.groups.join(' '));
    ElMessage.success(t('safety.safetyCopied'));
  } catch {
    ElMessage.warning(t('common.clipboardDenied'));
  }
}

watch(
  () => [props.modelValue, props.conversation?.peerId],
  () => {
    void loadSafetyNumber();
  }
);
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.drawer-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.peer-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid @border-color;
}

.peer-avatar {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background-color: #334155;
  color: #ffffff;
  font-size: 16px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}

.peer-name {
  font-size: 15px;
  font-weight: 600;
  color: @text-primary;
}

.peer-handle {
  font-size: 12px;
  color: @text-muted;
}

.e2ee-badge {
  background-color: #ecfdf5;
  border: 1px solid #a7f3d0;
  border-radius: @radius-sm;
  padding: 10px 12px;
  color: #065f46;

  strong {
    display: block;
    font-size: 13px;
    margin-bottom: 4px;
  }

  p {
    margin: 0;
    font-size: 12px;
    line-height: 1.5;
  }
}

.safety-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: @text-primary;
}

.loading-box {
  padding: 24px 0;
  text-align: center;
  font-size: 13px;
  color: @text-muted;
}

.qr-wrap {
  display: flex;
  justify-content: center;
  padding: 12px;
  background-color: #ffffff;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
}

.qr-img {
  width: 200px;
  height: 200px;
  display: block;
}

.digits-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 12px;
  background-color: @bg-subtle;
  border: 1px solid @border-color;
  border-radius: @radius-sm;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
  text-align: center;
}

.digit-group {
  letter-spacing: 1px;
}

.verify-tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: @text-secondary;
}
</style>
