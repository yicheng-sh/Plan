import { computed, ref } from 'vue';
import { syncNativeStatusBar } from '@/utils/nativePlatform';

export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'chat_theme_mode';
const THEME_TRANSITION_CLASS = 'theme-transitioning';
const THEME_TRANSITION_MS = 260;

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
let themeTransitionTimer: ReturnType<typeof setTimeout> | null = null;

function triggerThemeTransition(): void {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }
  const root = document.documentElement;
  if (themeTransitionTimer !== null) {
    clearTimeout(themeTransitionTimer);
    themeTransitionTimer = null;
  }
  root.classList.add(THEME_TRANSITION_CLASS);
  themeTransitionTimer = setTimeout(() => {
    themeTransitionTimer = null;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.classList.remove(THEME_TRANSITION_CLASS);
    }
  }, THEME_TRANSITION_MS);
}

export function applyThemeToDocument(mode: ThemeMode, withTransition = false): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(mode);
  effectiveTheme.value = effective;
  if (typeof document !== 'undefined') {
    if (withTransition) {
      triggerThemeTransition();
    }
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
      applyThemeToDocument('system', true);
    }
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
  }
}

export function initTheme(): void {
  themeMode.value = readStoredTheme();
  applyThemeToDocument(themeMode.value, false);
  ensureSystemThemeListener();
}

export function useTheme() {
  ensureSystemThemeListener();

  function setThemeMode(mode: ThemeMode): void {
    themeMode.value = mode;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
    applyThemeToDocument(mode, true);
  }

  return {
    themeMode,
    effectiveTheme,
    isDark: computed(() => effectiveTheme.value === 'dark'),
    setThemeMode
  };
}
