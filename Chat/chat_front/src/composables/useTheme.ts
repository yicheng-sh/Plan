import { computed, ref } from 'vue';
import { syncNativeStatusBar } from '@/utils/nativePlatform';

export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'chat_theme_mode';

function readStoredTheme(): ThemeMode {
  if (typeof localStorage === 'undefined') return 'system';
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'system') {
    return saved;
  }
  return 'system';
}

function resolveEffectiveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const themeMode = ref<ThemeMode>(readStoredTheme());
const effectiveTheme = ref<'light' | 'dark'>(resolveEffectiveTheme(themeMode.value));
let mediaListenerAttached = false;

export function applyThemeToDocument(mode: ThemeMode): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(mode);
  effectiveTheme.value = effective;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', effective);
    root.classList.toggle('dark', effective === 'dark');
  }
  void syncNativeStatusBar(effective);
  return effective;
}

function ensureSystemThemeListener(): void {
  if (mediaListenerAttached || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return;
  }
  mediaListenerAttached = true;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (themeMode.value === 'system') {
      applyThemeToDocument('system');
    }
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
  }
}

export function initTheme(): void {
  themeMode.value = readStoredTheme();
  applyThemeToDocument(themeMode.value);
  ensureSystemThemeListener();
}

export function useTheme() {
  ensureSystemThemeListener();

  function setThemeMode(mode: ThemeMode): void {
    themeMode.value = mode;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
    applyThemeToDocument(mode);
  }

  return {
    themeMode,
    effectiveTheme,
    isDark: computed(() => effectiveTheme.value === 'dark'),
    setThemeMode
  };
}
