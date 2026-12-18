import { describe, expect, it } from 'vitest';
import { isSoftKeyboardOpen } from '@/composables/useMobileViewport';

describe('V1.4 Stage 4: Mobile PWA visualViewport keyboard detection', () => {
  it('detects soft keyboard open when visualViewport shrinks by >= 120px and ignores small chrome fluctuations', () => {
    expect(isSoftKeyboardOpen(844, 844)).toBe(false);
    expect(isSoftKeyboardOpen(844, 780)).toBe(false);
    expect(isSoftKeyboardOpen(844, 724)).toBe(true);
    expect(isSoftKeyboardOpen(844, 510)).toBe(true);
    expect(isSoftKeyboardOpen(0, 500)).toBe(false);
    expect(isSoftKeyboardOpen(Number.NaN, 500)).toBe(false);
  });
});
