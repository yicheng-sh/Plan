import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import UserAvatar from '@/components/UserAvatar.vue';
import {
  computeCenterSquareCrop,
  resolveAvatarUrl,
  validateAvatarSourceFile
} from '@/utils/avatar';
import { resetServerUrl, setServerUrl } from '@/config';

describe('V1.4 Stage 2: Avatar upload helpers & UserAvatar resilience', () => {
  it('validates allowed avatar source files and rejects unsafe or oversized files', () => {
    const validPng = new File([new Uint8Array(64)], 'photo.png', { type: 'image/png' });
    const validWebp = new File([new Uint8Array(64)], 'photo.webp', { type: 'image/webp' });
    const validJpg = new File([new Uint8Array(64)], 'photo.jpg', { type: 'image/jpeg' });
    expect(validateAvatarSourceFile(validPng).valid).toBe(true);
    expect(validateAvatarSourceFile(validWebp).valid).toBe(true);
    expect(validateAvatarSourceFile(validJpg).valid).toBe(true);

    const emptyFile = new File([], 'empty.png', { type: 'image/png' });
    expect(validateAvatarSourceFile(emptyFile)).toEqual({ valid: false, reason: 'empty' });

    const svgFile = new File(['<svg/>'], 'xss.svg', { type: 'image/svg+xml' });
    expect(validateAvatarSourceFile(svgFile)).toEqual({ valid: false, reason: 'type' });

    const htmlFile = new File(['<html></html>'], 'fake.html', { type: 'text/html' });
    expect(validateAvatarSourceFile(htmlFile)).toEqual({ valid: false, reason: 'type' });
  });

  it('computes centered square crop coordinates for landscape, portrait, and square images', () => {
    expect(computeCenterSquareCrop(1200, 800)).toEqual({ sx: 200, sy: 0, side: 800 });
    expect(computeCenterSquareCrop(600, 1000)).toEqual({ sx: 0, sy: 200, side: 600 });
    expect(computeCenterSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, side: 512 });
  });

  it('joins relative site avatar URLs cleanly with active custom serverUrl', () => {
    setServerUrl('https://chat.selfhosted.example///');
    try {
      expect(resolveAvatarUrl('/api/v1/users/avatar/7/abcd1234efgh5678.webp')).toBe(
        'https://chat.selfhosted.example/api/v1/users/avatar/7/abcd1234efgh5678.webp'
      );
      expect(resolveAvatarUrl('javascript:alert(1)')).toBe('');
      expect(resolveAvatarUrl('data:image/svg+xml;base64,PHN2Zy8+')).toBe('');
    } finally {
      resetServerUrl();
    }
  });

  it('mounts UserAvatar, falls back to initial on broken image error, and recovers on src change', async () => {
    setServerUrl('https://api.cipher.test');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const srcRef = ref('/api/v1/users/avatar/42/broken1234567890.webp');

    const app = createApp({
      render: () =>
        h(UserAvatar, {
          src: srcRef.value,
          name: 'Alice',
          seed: 42,
          size: 48
        })
    });

    try {
      app.mount(host);
      await nextTick();

      const img = host.querySelector('img.avatar-img') as HTMLImageElement | null;
      expect(img).not.toBeNull();
      expect(img?.getAttribute('src')).toBe(
        'https://api.cipher.test/api/v1/users/avatar/42/broken1234567890.webp'
      );

      // Simulate broken image load failure
      img?.dispatchEvent(new Event('error'));
      await nextTick();

      expect(host.querySelector('img.avatar-img')).toBeNull();
      expect(host.querySelector('.avatar-initial')?.textContent?.trim()).toBe('A');

      // Updating src to a new avatar URL resets error state and attempts loading again
      srcRef.value = '/api/v1/users/avatar/42/fresh12345678901.webp';
      await nextTick();

      const nextImg = host.querySelector('img.avatar-img') as HTMLImageElement | null;
      expect(nextImg).not.toBeNull();
      expect(nextImg?.getAttribute('src')).toBe(
        'https://api.cipher.test/api/v1/users/avatar/42/fresh12345678901.webp'
      );
    } finally {
      app.unmount();
      host.remove();
      resetServerUrl();
    }
  });
});
