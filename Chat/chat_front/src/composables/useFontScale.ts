import { ref } from 'vue';

export type ChatFontScale = 'sm' | 'md' | 'lg';

export const FONT_SCALE_STORAGE_KEY = 'chat_font_scale';

function readStoredFontScale(): ChatFontScale {
  if (typeof localStorage === 'undefined') return 'md';
  const saved = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
  if (saved === 'sm' || saved === 'md' || saved === 'lg') {
    return saved;
  }
  return 'md';
}

const fontScale = ref<ChatFontScale>(readStoredFontScale());

function applyDomFontScale(scale: ChatFontScale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-font-scale', scale);
}

export function initFontScale(): void {
  fontScale.value = readStoredFontScale();
  applyDomFontScale(fontScale.value);
}

export function useFontScale() {
  function setFontScale(next: ChatFontScale): void {
    if (next !== 'sm' && next !== 'md' && next !== 'lg') return;
    fontScale.value = next;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FONT_SCALE_STORAGE_KEY, next);
    }
    applyDomFontScale(next);
  }

  return {
    fontScale,
    setFontScale
  };
}
