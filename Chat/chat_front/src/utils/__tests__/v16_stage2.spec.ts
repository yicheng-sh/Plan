import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type FunctionalComponent } from 'vue';
import { i18n } from '@/i18n/index';
import MediaMessageBubble from '@/components/MediaMessageBubble.vue';
import {
  encryptMediaBytes,
  isVideoMime
} from '@/crypto/mediaCrypto';
import * as mediaApi from '@/api/media';
import {
  buildContactQrUri,
  decodeQrFromImageBlob,
  generateContactQrDataUrl,
  parseContactQrInput
} from '@/utils/contactQr';
import { revokeAllMediaObjectUrls } from '@/utils/mediaUrlRegistry';
import type { LocalMessage } from '@/types/message';

const ElProgressStub: FunctionalComponent = () => h('div', { class: 'el-progress-stub' });

describe('V1.6 Stage 2: In-Bubble Encrypted Video Player & Contact QR Card/Scanner', () => {
  const mountedApps: Array<{ unmount: () => void; el: HTMLElement }> = [];

  afterEach(() => {
    for (const item of mountedApps.splice(0)) {
      item.unmount();
      item.el.remove();
    }
    revokeAllMediaObjectUrls();
    vi.restoreAllMocks();
    delete (globalThis as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  });

  it('Test 1: detects video MIME/extensions and renders poster -> AES-256-GCM inline video -> codec fallback', async () => {
    expect(isVideoMime('video/mp4')).toBe(true);
    expect(isVideoMime('video/quicktime')).toBe(true);
    expect(isVideoMime('application/octet-stream', 'clip.MOV')).toBe(true);
    expect(isVideoMime('application/pdf', 'doc.pdf')).toBe(false);

    const fakeVideoBytes = new TextEncoder().encode('ftypmp42-fake-encrypted-video-payload').buffer;
    const encrypted = await encryptMediaBytes(fakeVideoBytes);

    vi.spyOn(mediaApi, 'requestPresignDownload').mockResolvedValue({
      object_key: 'vid_obj_1',
      download_url: 'https://minio.local/encrypted-vid.bin',
      size_bytes: encrypted.ciphertext.byteLength,
      expires_at: new Date(Date.now() + 900_000).toISOString()
    });
    vi.spyOn(mediaApi, 'downloadEncryptedBlob').mockResolvedValue(
      encrypted.ciphertext.buffer.slice(
        encrypted.ciphertext.byteOffset,
        encrypted.ciphertext.byteOffset + encrypted.ciphertext.byteLength
      ) as ArrayBuffer
    );

    const videoMsg: LocalMessage = {
      id: 'vid_msg_1',
      serverMsgId: 'srv_vid_1',
      peerId: 2,
      senderId: 2,
      direction: 'in',
      contentType: 'video',
      plaintextPayload: {
        v: 1,
        type: 'video',
        text: '实拍巡检短视频',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'vid_obj_1',
          file_key_b64: encrypted.fileKeyB64,
          iv_b64: encrypted.ivB64,
          sha256: encrypted.sha256Hex,
          mime: 'video/quicktime',
          name: 'patrol.mov',
          size: fakeVideoBytes.byteLength,
          duration_sec: 12,
          thumb_b64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
        }
      },
      status: 'read',
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: false,
      viewOnceConsumed: false,
      createdAt: Date.now()
    };

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const app = createApp(() => h(MediaMessageBubble, { message: videoMsg }));
    app.use(i18n);
    app.component('ElProgress', ElProgressStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    // 1. Renders encrypted poster card with formatted duration 0:12 & caption
    const posterBtn = mountEl.querySelector('[data-testid="video-message-card"]') as HTMLButtonElement;
    expect(posterBtn).toBeTruthy();
    expect(posterBtn.textContent).toContain('0:12');
    expect(mountEl.querySelector('[data-testid="video-caption-text"]')?.textContent).toContain('实拍巡检短视频');

    // 2. Click poster -> verifies SHA-256 & decrypts AES-256-GCM -> mounts inline <video> player
    posterBtn.click();
    for (let tick = 0; tick < 20; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await nextTick();
      if (mountEl.querySelector('[data-testid="inline-video-player"]')) break;
    }

    const videoEl = mountEl.querySelector('[data-testid="inline-video-player"]') as HTMLVideoElement;
    expect(videoEl).toBeTruthy();
    expect(videoEl.getAttribute('src')).toMatch(/^blob:/);

    // 3. Simulate unsupported HEVC .mov codec error -> switches cleanly to local save fallback
    videoEl.dispatchEvent(new Event('error'));
    await nextTick();
    expect(mountEl.querySelector('[data-testid="video-codec-fallback"]')).toBeTruthy();
    expect(mountEl.querySelector('[data-testid="video-save-fallback-btn"]')).toBeTruthy();
  });

  it('Test 2: generates Contact QR DataURL and parses URIs / @handles / image QR blobs', async () => {
    const uri = buildContactQrUri('bob_e2ee');
    expect(uri).toBe('cipherchat://contact?u=bob_e2ee');

    expect(parseContactQrInput(uri)).toBe('bob_e2ee');
    expect(parseContactQrInput('https://chat.local/contact?u=alice_01')).toBe('alice_01');
    expect(parseContactQrInput('@charlie_sec')).toBe('charlie_sec');
    expect(parseContactQrInput('david_99')).toBe('david_99');
    expect(parseContactQrInput('bad username!!')).toBeNull();

    const dataUrl = await generateContactQrDataUrl('bob_e2ee');
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    // Mock BarcodeDetector + createImageBitmap for image-file QR decode
    const origCreateBitmap = globalThis.createImageBitmap;
    (globalThis as unknown as { createImageBitmap: () => Promise<{ close: () => void }> }).createImageBitmap =
      vi.fn().mockResolvedValue({ close: vi.fn() });
    (globalThis as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
      async detect() {
        return [{ rawValue: 'cipherchat://contact?u=scanned_peer_42' }];
      }
    };

    try {
      const decoded = await decodeQrFromImageBlob(new Blob(['png'], { type: 'image/png' }));
      expect(decoded).toBe('scanned_peer_42');
    } finally {
      globalThis.createImageBitmap = origCreateBitmap;
    }
  });
});
