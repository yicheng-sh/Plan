<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('safety.cryptoProofTitle')"
    width="480px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div v-if="message" class="proof-body" data-testid="crypto-proof-dialog">
      <!-- 顶部验真徽章 -->
      <div class="proof-hero">
        <div class="proof-shield">
          <ChatIcon name="shield-verified" :size="24" />
        </div>
        <div class="proof-hero-meta">
          <div class="proof-title">{{ t('safety.cryptoProofProtected') }}</div>
          <span class="protocol-pill">
            {{
              proof?.envelopeType === 1
                ? t('safety.cryptoProofX3dh')
                : t('safety.cryptoProofRatchet')
            }}
          </span>
        </div>
      </div>

      <!-- 真实 Base64 密文快照 -->
      <template v-if="proof">
        <section class="code-card">
          <div class="code-card-head">
            <span class="code-card-title">{{ t('safety.cryptoProofCipherLabel') }}</span>
            <div class="code-card-actions">
              <span class="bytes-badge">{{ proof.ciphertextBytes }} Bytes</span>
              <button
                type="button"
                class="copy-chip"
                :class="{ 'is-copied': copiedTarget === 'cipher' }"
                data-testid="copy-cipher-btn"
                @click="copyText(proof.ciphertextPreview, 'cipher')"
              >
                <ChatIcon :name="copiedTarget === 'cipher' ? 'check' : 'copy'" :size="12" />
                <span>{{ copiedTarget === 'cipher' ? t('common.copied') : t('safety.cryptoProofCopyCipher') }}</span>
              </button>
            </div>
          </div>
          <pre class="code-box">{{ proof.ciphertextPreview }}</pre>
        </section>

        <!-- 媒体 SHA-256 与 AES-256-GCM 校验区 -->
        <section v-if="proof.mediaSha256" class="code-card">
          <div class="code-card-head">
            <span class="code-card-title">{{ t('safety.cryptoProofMediaLabel') }}</span>
            <button
              type="button"
              class="copy-chip"
              :class="{ 'is-copied': copiedTarget === 'sha' }"
              data-testid="copy-sha-btn"
              @click="copyText(proof.mediaSha256, 'sha')"
            >
              <ChatIcon :name="copiedTarget === 'sha' ? 'check' : 'copy'" :size="12" />
              <span>{{ copiedTarget === 'sha' ? t('common.copied') : t('safety.cryptoProofCopySha') }}</span>
            </button>
          </div>
          <div class="media-alg-row">{{ t('safety.cryptoProofMediaAlg') }}</div>
          <pre class="code-box sha-box">{{ proof.mediaSha256 }}</pre>
        </section>

        <p class="proof-note">{{ t('safety.cryptoProofNote') }}</p>
      </template>

      <!-- 历史旧消息无快照优雅降级 -->
      <div v-else class="legacy-box">
        <ChatIcon name="shield-e2ee" :size="17" class="legacy-shield" />
        <span>{{ t('safety.cryptoProofLegacy') }}</span>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import type { LocalMessage } from '@/types/message';

const props = defineProps<{
  modelValue: boolean;
  message: LocalMessage | null;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { t } = useI18n();
const proof = computed(() => props.message?.cryptoProof ?? null);
const copiedTarget = ref<'cipher' | 'sha' | null>(null);
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null;

async function copyText(text: string, target: 'cipher' | 'sha'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedTarget.value = target;
    if (copiedResetTimer) clearTimeout(copiedResetTimer);
    copiedResetTimer = setTimeout(() => {
      copiedResetTimer = null;
      copiedTarget.value = null;
    }, 1600);
    ElMessage.success(t('common.copied'));
  } catch {
    ElMessage.warning(t('common.clipboardDenied'));
  }
}

onBeforeUnmount(() => {
  if (copiedResetTimer) clearTimeout(copiedResetTimer);
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.proof-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.proof-hero {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: @radius-md;
  background-color: @verified-bg;
  border: 1px solid @glass-border;
}

.proof-shield {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 6px 16px @verified-glow;
}

.proof-hero-meta {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.proof-title {
  font-size: 14px;
  font-weight: 600;
  color: @text-primary;
}

.protocol-pill {
  display: inline-flex;
  align-self: flex-start;
  font-size: 11px;
  font-weight: 600;
  color: @verified-color;
  background-color: @bg-surface;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid @glass-border;
}

.code-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: @radius-sm;
  background-color: @code-bg;
  border: 1px solid @border-color;
}

.code-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.code-card-title {
  font-size: 12px;
  font-weight: 600;
  color: @text-secondary;
}

.code-card-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bytes-badge {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: @text-muted;
  background-color: @bg-surface;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid @border-color;
}

.copy-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @text-primary;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover {
    border-color: @accent-color;
    color: @accent-color;
  }

  &:active {
    transform: scale(0.96);
  }

  &.is-copied {
    border-color: rgba(16, 185, 129, 0.38);
    background-color: @verified-bg;
    color: @verified-color;
  }
}

.media-alg-row {
  font-size: 11.5px;
  color: @verified-color;
  font-weight: 500;
}

.code-box {
  margin: 0;
  padding: 8px 10px;
  border-radius: 6px;
  background-color: @bg-surface;
  border: 1px solid @border-subtle;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: @text-primary;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 140px;
  overflow-y: auto;
  user-select: all;
}

.sha-box {
  font-size: 11.5px;
}

.proof-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: @text-secondary;
}

.legacy-box {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: @radius-sm;
  background-color: @bg-subtle;
  border: 1px solid @border-color;
  font-size: 12.5px;
  line-height: 1.6;
  color: @text-secondary;
}
</style>
