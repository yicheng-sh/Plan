<template>
  <span class="formatted-text">
    <template v-for="(tok, idx) in tokens" :key="idx">
      <div v-if="tok.type === 'code_block'" class="code-block-card">
        <div class="code-block-head">
          <span class="code-lang-pill">{{ tok.lang || t('stageB.codePlain') }}</span>
          <button
            type="button"
            class="code-copy-btn"
            :class="{ copied: copiedBlockIdx === idx }"
            @click.stop="copyCodeBlock(idx, tok.code)"
          >
            <ChatIcon :name="copiedBlockIdx === idx ? 'check' : 'copy'" :size="12" />
            <span>{{ copiedBlockIdx === idx ? t('stageB.codeCopied') : t('stageB.codeCopy') }}</span>
          </button>
        </div>
        <pre class="code-block-pre"><code>{{ tok.code }}</code></pre>
      </div>
      <code v-else-if="tok.type === 'inline_code'" class="inline-code-pill">{{ tok.code }}</code>
      <button
        v-else-if="tok.type === 'link'"
        type="button"
        class="safe-link-btn"
        :title="tok.url"
        @click.stop="confirmAndOpenLink(tok.url)"
      >
        <span>{{ tok.display }}</span>
        <ChatIcon name="external-link" :size="11" class="safe-link-icon" />
      </button>
      <span v-else>{{ tok.text }}</span>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import { extractUrlHostname, tokenizeMessageText } from '@/utils/messageFormatter';

const props = defineProps<{
  text: string;
}>();

const { t } = useI18n();
const tokens = computed(() => tokenizeMessageText(props.text));
const copiedBlockIdx = ref<number | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

async function copyCodeBlock(idx: number, code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(code);
    copiedBlockIdx.value = idx;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedBlockIdx.value = null;
      copiedTimer = null;
    }, 1800);
  } catch {
    ElMessage.warning(t('common.clipboardDenied'));
  }
}

async function confirmAndOpenLink(url: string): Promise<void> {
  const host = extractUrlHostname(url);
  try {
    await ElMessageBox.confirm(
      t('stageB.externalLinkConfirm', { host, url }),
      t('stageB.externalLinkTitle'),
      {
        confirmButtonText: t('stageB.externalLinkOpen'),
        cancelButtonText: t('common.cancel'),
        type: 'info'
      }
    );
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    // User cancelled external navigation
  }
}

onBeforeUnmount(() => {
  if (copiedTimer) {
    clearTimeout(copiedTimer);
    copiedTimer = null;
  }
});
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.formatted-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.code-block-card {
  margin: 6px 0;
  border-radius: 12px;
  background-color: @code-bg;
  border: 1px solid @border-color;
  overflow: hidden;
  white-space: normal;
}

.code-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid @border-subtle;
}

.code-lang-pill {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: @text-muted;
}

.code-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background-color: @bg-surface;
  color: @text-secondary;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;

  &:hover {
    color: @accent-color;
  }

  &.copied {
    color: @verified-color;
    background-color: @verified-bg;
  }
}

.code-block-pre {
  margin: 0;
  padding: 10px 12px;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.55;
  color: @text-primary;
  white-space: pre;
}

.inline-code-pill {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.88em;
  padding: 1px 6px;
  border-radius: 6px;
  background-color: @code-bg;
  border: 1px solid @border-subtle;
  color: @text-primary;
}

.safe-link-btn {
  display: inline;
  border: none;
  background: transparent;
  padding: 0;
  margin: 0;
  font: inherit;
  color: @accent-color;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  word-break: break-all;

  &:hover {
    color: @accent-hover;
  }
}

.safe-link-icon {
  margin-left: 3px;
  opacity: 0.8;
  vertical-align: -1px;
}
</style>
