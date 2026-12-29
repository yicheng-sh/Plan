<template>
  <div class="emoji-panel" data-testid="emoji-picker-panel">
    <!-- 顶部胶囊搜索框 -->
    <div class="emoji-search-wrap">
      <div class="emoji-search-capsule">
        <ChatIcon name="search" :size="14" class="emoji-search-icon" />
        <input
          ref="searchInputRef"
          v-model="query"
          type="text"
          class="emoji-search-input"
          data-testid="emoji-search-input"
          :placeholder="t('emojiPicker.searchPlaceholder')"
          :aria-label="t('emojiPicker.searchPlaceholder')"
          @keydown="handleSearchKeydown"
        >
        <button
          v-if="query"
          type="button"
          class="emoji-search-clear"
          :aria-label="t('common.close')"
          @click="query = ''"
        >
          <ChatIcon name="x" :size="13" />
        </button>
      </div>
    </div>

    <!-- 分类导航条（非搜索态展示） -->
    <nav v-if="!isSearching" class="emoji-cat-tabs" :aria-label="t('chat.emoji')">
      <button
        v-if="recentEmojis.length > 0"
        type="button"
        class="emoji-cat-btn"
        :class="{ active: activeCategory === 'recent' }"
        data-testid="emoji-cat-recent"
        :title="t('emojiPicker.catRecent')"
        :aria-label="t('emojiPicker.catRecent')"
        @click="scrollToCategory('recent')"
      >
        <ChatIcon name="clock" :size="15" />
      </button>
      <button
        v-for="cat in EMOJI_CATEGORIES"
        :key="cat.id"
        type="button"
        class="emoji-cat-btn"
        :class="{ active: activeCategory === cat.id }"
        :data-testid="`emoji-cat-${cat.id}`"
        :title="t(cat.labelKey)"
        :aria-label="t(cat.labelKey)"
        @click="scrollToCategory(cat.id)"
      >
        <span class="cat-glyph" aria-hidden="true">{{ cat.icon }}</span>
      </button>
    </nav>

    <!-- 表情网格滚动视口 -->
    <div ref="scrollBodyRef" class="emoji-scroll-body" @scroll="handleBodyScroll">
      <template v-if="isSearching">
        <div v-if="filteredList.length === 0" class="emoji-empty" data-testid="emoji-search-empty">
          {{ t('emojiPicker.emptySearch') }}
        </div>
        <div v-else class="emoji-grid" data-testid="emoji-search-results">
          <button
            v-for="(item, idx) in filteredList"
            :key="item.emoji"
            type="button"
            class="emoji-cell"
            :class="{ 'is-highlighted': idx === highlightedSearchIdx }"
            @mouseenter="highlightedSearchIdx = idx"
            @click="handlePick(item.emoji)"
          >
            {{ item.emoji }}
          </button>
        </div>
      </template>

      <template v-else>
        <!-- 最近常用分区 -->
        <section
          v-if="recentEmojis.length > 0"
          :ref="(el) => setSectionRef('recent', el as HTMLElement | null)"
          class="emoji-section"
          data-testid="emoji-section-recent"
        >
          <div class="emoji-section-head">
            <span>{{ t('emojiPicker.catRecent') }}</span>
            <button
              type="button"
              class="clear-recent-btn"
              data-testid="emoji-clear-recent"
              @click="handleClearRecent"
            >
              {{ t('emojiPicker.clearRecent') }}
            </button>
          </div>
          <div class="emoji-grid">
            <button
              v-for="em in recentEmojis"
              :key="`recent-${em}`"
              type="button"
              class="emoji-cell"
              @click="handlePick(em)"
            >
              {{ em }}
            </button>
          </div>
        </section>

        <!-- 6 大精选分类分区 -->
        <section
          v-for="cat in EMOJI_CATEGORIES"
          :key="cat.id"
          :ref="(el) => setSectionRef(cat.id, el as HTMLElement | null)"
          class="emoji-section"
          :data-testid="`emoji-section-${cat.id}`"
        >
          <div class="emoji-section-head">
            <span>{{ t(cat.labelKey) }}</span>
          </div>
          <div class="emoji-grid">
            <button
              v-for="entry in groupedByCategory[cat.id]"
              :key="entry.emoji"
              type="button"
              class="emoji-cell"
              @click="handlePick(entry.emoji)"
            >
              {{ entry.emoji }}
            </button>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ChatIcon from '@/components/ChatIcon.vue';
import {
  clearRecentEmojis,
  EMOJI_CATALOG,
  EMOJI_CATEGORIES,
  loadRecentEmojis,
  recordRecentEmoji,
  searchEmojis,
  type EmojiCategoryId,
  type EmojiEntry
} from '@/utils/emojiCatalog';

type SectionKey = 'recent' | EmojiCategoryId;

const emit = defineEmits<{
  (e: 'select', emoji: string): void;
}>();

const { t } = useI18n();
const query = ref('');
const highlightedSearchIdx = ref(0);
const recentEmojis = ref<string[]>(loadRecentEmojis());
const activeCategory = ref<SectionKey>(recentEmojis.value.length > 0 ? 'recent' : 'smileys');
const scrollBodyRef = ref<HTMLElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);
const sectionEls = new Map<SectionKey, HTMLElement>();

const isSearching = computed(() => query.value.trim().length > 0);
const filteredList = computed(() => searchEmojis(query.value));

watch(query, () => {
  highlightedSearchIdx.value = 0;
});

function handleSearchKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && query.value.length > 0) {
    event.preventDefault();
    event.stopPropagation();
    query.value = '';
    return;
  }
  if (!isSearching.value || filteredList.value.length === 0) return;
  const total = filteredList.value.length;

  if (event.key === 'Enter') {
    event.preventDefault();
    const target = filteredList.value[highlightedSearchIdx.value] ?? filteredList.value[0];
    if (target) {
      handlePick(target.emoji);
    }
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    highlightedSearchIdx.value = (highlightedSearchIdx.value + 1) % total;
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    highlightedSearchIdx.value = (highlightedSearchIdx.value - 1 + total) % total;
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    highlightedSearchIdx.value = Math.min(total - 1, highlightedSearchIdx.value + 8);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    highlightedSearchIdx.value = Math.max(0, highlightedSearchIdx.value - 8);
  }
}

const groupedByCategory = computed<Record<EmojiCategoryId, EmojiEntry[]>>(() => {
  const map: Record<EmojiCategoryId, EmojiEntry[]> = {
    smileys: [],
    gestures: [],
    hearts: [],
    nature: [],
    food: [],
    objects: []
  };
  for (const item of EMOJI_CATALOG) {
    map[item.category].push(item);
  }
  return map;
});

function setSectionRef(key: SectionKey, el: HTMLElement | null): void {
  if (el) sectionEls.set(key, el);
  else sectionEls.delete(key);
}

function scrollToCategory(key: SectionKey): void {
  activeCategory.value = key;
  const container = scrollBodyRef.value;
  const target = sectionEls.get(key);
  if (!container || !target) return;
  const targetTop = target.offsetTop - container.offsetTop;
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top: Math.max(0, targetTop - 4), behavior: 'smooth' });
  } else {
    container.scrollTop = Math.max(0, targetTop - 4);
  }
}

function handleBodyScroll(): void {
  if (isSearching.value) return;
  const container = scrollBodyRef.value;
  if (!container) return;
  const scrollPos = container.scrollTop + 28;

  const order: SectionKey[] =
    recentEmojis.value.length > 0
      ? ['recent', ...EMOJI_CATEGORIES.map((c) => c.id)]
      : EMOJI_CATEGORIES.map((c) => c.id);

  let current: SectionKey = order[0];
  for (const key of order) {
    const el = sectionEls.get(key);
    if (el && el.offsetTop - container.offsetTop <= scrollPos) {
      current = key;
    }
  }
  activeCategory.value = current;
}

function handlePick(emoji: string): void {
  recentEmojis.value = recordRecentEmoji(emoji);
  emit('select', emoji);
}

function handleClearRecent(): void {
  clearRecentEmojis();
  recentEmojis.value = [];
  if (activeCategory.value === 'recent') {
    activeCategory.value = 'smileys';
  }
}

function refreshRecents(): void {
  recentEmojis.value = loadRecentEmojis();
}

function focusSearch(): void {
  searchInputRef.value?.focus();
}

onMounted(() => {
  refreshRecents();
});

defineExpose({ refreshRecents, focusSearch });
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.emoji-panel {
  width: 316px;
  max-width: calc(100vw - 40px);
  display: flex;
  flex-direction: column;
  gap: 6px;
  user-select: none;
}

.emoji-search-wrap {
  padding: 2px 2px 0;
}

.emoji-search-capsule {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 10px;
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
    box-shadow: 0 0 0 2.5px @accent-soft;
  }
}

.emoji-search-icon {
  color: @text-muted;
  flex-shrink: 0;
}

.emoji-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 12.5px;
  color: @text-primary;
  outline: none;

  &::placeholder {
    color: @text-muted;
  }
}

.emoji-search-clear {
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: @text-muted;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;

  &:hover {
    background-color: @bg-hover;
    color: @text-primary;
  }
}

.emoji-cat-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  padding: 3px;
  border-radius: 11px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
}

.emoji-cat-btn {
  flex: 1;
  height: 28px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: @text-secondary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring,
    box-shadow @dur-fast ease;

  .cat-glyph {
    font-size: 15px;
    line-height: 1;
    filter: saturate(0.85);
    transition: transform @dur-fast @ease-spring, filter @dur-fast ease;
  }

  &:hover {
    color: @text-primary;
    background-color: @bg-hover;

    .cat-glyph {
      filter: saturate(1);
      transform: scale(1.1);
    }
  }

  &:active {
    transform: scale(0.92);
  }

  &.active {
    background-color: @seg-active-bg;
    color: @accent-color;
    box-shadow: @seg-active-shadow;

    .cat-glyph {
      filter: saturate(1.05);
    }
  }
}

.emoji-scroll-body {
  height: 248px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 2px 4px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.emoji-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.emoji-section-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: @text-muted;
  background: @glass-bg;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border-radius: 6px;
}

.clear-recent-btn {
  border: none;
  background: transparent;
  color: @text-muted;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  padding: 1px 6px;
  border-radius: 999px;
  transition: color @dur-fast ease, background-color @dur-fast ease;

  &:hover {
    color: @accent-color;
    background-color: @accent-soft;
  }
}

.emoji-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
}

.emoji-cell {
  border: none;
  background: transparent;
  font-size: 20px;
  line-height: 1;
  height: 36px;
  width: 100%;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition:
    background-color 110ms ease,
    transform 140ms @ease-spring;

  &:hover,
  &.is-highlighted {
    background-color: @bg-hover;
    transform: scale(1.22);
  }

  &.is-highlighted {
    box-shadow: inset 0 0 0 1.5px rgba(59, 130, 246, 0.42);
  }

  &:active {
    transform: scale(0.94);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: -2px;
  }
}

.emoji-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-size: 12.5px;
  color: @text-muted;
  padding: 24px 12px;
}
</style>
