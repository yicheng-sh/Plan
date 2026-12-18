import { onBeforeUnmount, onMounted } from 'vue';

const SOFT_KEYBOARD_DELTA_PX = 120;

/**
 * Determines whether a mobile soft keyboard is likely open by comparing layout height vs visualViewport height.
 */
export function isSoftKeyboardOpen(layoutHeight: number, visualHeight: number): boolean {
  if (!Number.isFinite(layoutHeight) || !Number.isFinite(visualHeight)) return false;
  if (layoutHeight <= 0 || visualHeight <= 0) return false;
  return layoutHeight - visualHeight >= SOFT_KEYBOARD_DELTA_PX;
}

export interface MobileViewportOptions {
  syncCssVar?: boolean;
  onKeyboardOpen?: () => void;
}

/**
 * Keeps PWA chat layout aligned with `window.visualViewport` so iOS/Android soft keyboards
 * smoothly shrink `--app-dvh` and preserve bottom scroll visibility without covering the composer.
 */
export function useMobileViewport(options: MobileViewportOptions = {}): void {
  const { syncCssVar = true, onKeyboardOpen } = options;
  let prevKeyboardOpen = false;
  let baselineHeight = 0;

  function applyViewportMetrics(): void {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    const currentLayout = Math.max(window.innerHeight || 0, baselineHeight);
    if (vv.height > baselineHeight) {
      baselineHeight = vv.height;
    }

    const keyboardNowOpen = isSoftKeyboardOpen(currentLayout, vv.height);

    if (syncCssVar && typeof document !== 'undefined') {
      if (keyboardNowOpen) {
        document.documentElement.style.setProperty('--app-dvh', `${Math.round(vv.height)}px`);
      } else {
        document.documentElement.style.removeProperty('--app-dvh');
      }
    }

    if (keyboardNowOpen && !prevKeyboardOpen) {
      onKeyboardOpen?.();
    }
    prevKeyboardOpen = keyboardNowOpen;
  }

  onMounted(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    baselineHeight = Math.max(window.innerHeight || 0, window.visualViewport.height || 0);
    window.visualViewport.addEventListener('resize', applyViewportMetrics);
    window.visualViewport.addEventListener('scroll', applyViewportMetrics);
    applyViewportMetrics();
  });

  onBeforeUnmount(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    window.visualViewport.removeEventListener('resize', applyViewportMetrics);
    window.visualViewport.removeEventListener('scroll', applyViewportMetrics);
    if (syncCssVar && typeof document !== 'undefined') {
      document.documentElement.style.removeProperty('--app-dvh');
    }
  });
}
