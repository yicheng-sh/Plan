import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App, type FunctionalComponent, type VNode } from 'vue';
import { createStore, type Store } from 'vuex';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import MediaMessageBubble from '@/components/MediaMessageBubble.vue';
import MessageComposer from '@/components/chat/MessageComposer.vue';
import EmojiPickerPanel from '@/components/chat/EmojiPickerPanel.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import SessionDetailsDrawer from '@/components/SessionDetailsDrawer.vue';
import PrivacySettingsDialog from '@/components/PrivacySettingsDialog.vue';
import CryptoProofDialog from '@/components/chat/CryptoProofDialog.vue';
import {
  claimActiveMediaPlayback,
  getActiveMediaPlaybackId,
  pauseActiveMediaPlayback,
  registerMediaObjectUrl,
  revokeAllMediaObjectUrls,
  revokeMediaObjectUrl
} from '@/utils/mediaUrlRegistry';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

function makeConversation(overrides: Partial<LocalConversation> = {}): LocalConversation {
  return {
    peerId: 88,
    peerUsername: 'alice_sec',
    peerNickname: 'Alice',
    remark: '阿丽丝',
    peerAvatar: '',
    lastMsgPreview: '',
    lastMsgAt: Date.now(),
    unreadCount: 0,
    pinned: false,
    muted: false,
    burnTtlSeconds: 0,
    ...overrides
  };
}

function makeMessage(overrides: Partial<LocalMessage> = {}): LocalMessage {
  return {
    id: 'msg-v162-1',
    serverMsgId: 'srv-v162-1',
    peerId: 88,
    senderId: 88,
    direction: 'in',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: 'Hello V1.6.2!',
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: 'delivered',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    createdAt: Date.now(),
    ...overrides
  };
}

const ElDialogStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-dialog-stub' }, [slots.default?.(), slots.footer?.()]);
const ElDrawerStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-drawer-stub' }, slots.default?.());
const ElPopoverStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-popover-stub' }, [slots.reference?.(), slots.default?.()]);
const ElDropdownStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-dropdown-stub' }, [slots.default?.(), slots.dropdown?.()]);
const ElDropdownMenuStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-dropdown-menu-stub' }, slots.default?.());
const ElDropdownItemStub: FunctionalComponent = (_props, { slots }) =>
  h('button', { type: 'button', class: 'el-dropdown-item-stub' }, slots.default?.());
const ElProgressStub: FunctionalComponent = () => h('div', { class: 'el-progress-stub' });
const ElCheckboxStub: FunctionalComponent = (_props, { slots }) =>
  h('label', { class: 'el-checkbox-stub' }, slots.default?.());
const ElButtonStub: FunctionalComponent = (props: Record<string, unknown>, { slots, attrs }) =>
  h(
    'button',
    {
      type: 'button',
      class: 'el-button-stub',
      disabled: Boolean(props.disabled),
      ...attrs
    },
    slots.default?.()
  );
const ElInputStub: FunctionalComponent = (props: Record<string, unknown>, { emit, attrs }) =>
  h('input', {
    class: 'el-input-stub',
    value: (props.modelValue as string | undefined) ?? '',
    placeholder: (props.placeholder as string | undefined) ?? '',
    onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
    ...attrs
  });
const ElSelectStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-select-stub' }, slots.default?.());
const ElOptionStub: FunctionalComponent = () => h('div', { class: 'el-option-stub' });
const ElSwitchStub: FunctionalComponent = () => h('button', { type: 'button', class: 'el-switch-stub' });
const ElAlertStub: FunctionalComponent = (props: Record<string, unknown>) =>
  h('div', { class: 'el-alert-stub' }, String(props.title ?? ''));

const ALL_EL_STUBS: Record<string, FunctionalComponent> = {
  ElDialog: ElDialogStub,
  ElDrawer: ElDrawerStub,
  ElPopover: ElPopoverStub,
  ElDropdown: ElDropdownStub,
  ElDropdownMenu: ElDropdownMenuStub,
  ElDropdownItem: ElDropdownItemStub,
  ElProgress: ElProgressStub,
  ElCheckbox: ElCheckboxStub,
  ElButton: ElButtonStub,
  ElInput: ElInputStub,
  ElSelect: ElSelectStub,
  ElOption: ElOptionStub,
  ElSwitch: ElSwitchStub,
  ElAlert: ElAlertStub
};

describe('V1.6.2 Deep UX Refinement: Exclusive Media Playback, Caret Emoji & Tactile Security', () => {
  let activeApp: App | null = null;
  let activeHost: HTMLElement | null = null;

  function mountTestView(
    renderVNode: () => VNode,
    options?: {
      store?: Store<unknown>;
      stubs?: Record<string, FunctionalComponent>;
    }
  ): HTMLElement {
    activeHost = document.createElement('div');
    document.body.appendChild(activeHost);
    activeApp = createApp({ render: renderVNode });
    if (options?.store) {
      activeApp.use(options.store);
    }
    activeApp.use(i18n);
    const stubs = options?.stubs ?? ALL_EL_STUBS;
    for (const [name, comp] of Object.entries(stubs)) {
      activeApp.component(name, comp);
    }
    activeApp.mount(activeHost);
    return activeHost;
  }

  afterEach(() => {
    revokeAllMediaObjectUrls();
    vi.restoreAllMocks();
    if (activeApp) {
      activeApp.unmount();
      activeApp = null;
    }
    if (activeHost) {
      activeHost.remove();
      activeHost = null;
    }
  });

  it('coordinates exclusive single-stream media playback and silences on pause/revoke', () => {
    const pauseVoiceA = vi.fn();
    const pauseVideoB = vi.fn();

    claimActiveMediaPlayback('voice-a', pauseVoiceA);
    expect(getActiveMediaPlaybackId()).toBe('voice-a');

    // Starting video B must automatically pause voice A
    claimActiveMediaPlayback('video-b', pauseVideoB);
    expect(pauseVoiceA).toHaveBeenCalledTimes(1);
    expect(getActiveMediaPlaybackId()).toBe('video-b');

    // Global lock/pause silences video B
    pauseActiveMediaPlayback();
    expect(pauseVideoB).toHaveBeenCalledTimes(1);
    expect(getActiveMediaPlaybackId()).toBeNull();
  });

  it('reactively syncs decrypted image ObjectURLs into MediaMessageBubble in real time', async () => {
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const imgMsg = makeMessage({
      id: 'img-reactive-1',
      contentType: 'image',
      plaintextPayload: {
        v: 1,
        type: 'image',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'obj-img-1',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 'h',
          mime: 'image/jpeg',
          name: 'photo.jpg',
          size: 20480
        }
      }
    });

    const host = mountTestView(() => h(MediaMessageBubble, { message: imgMsg }));
    expect(host.querySelector('[data-testid="encrypted-image-placeholder"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="frameless-image-preview"]')).toBeNull();

    // Simulate image decrypted from SessionDetailsDrawer shared media grid
    registerMediaObjectUrl('img-reactive-1', 'blob:https://cipherchat.local/decrypted-1');
    await nextTick();
    expect(host.querySelector('[data-testid="frameless-image-preview"]')).not.toBeNull();

    // Simulate burn/delete revocation
    revokeMediaObjectUrl('img-reactive-1');
    await nextTick();
    expect(host.querySelector('[data-testid="encrypted-image-placeholder"]')).not.toBeNull();
  });

  it('supports keyboard ArrowRight/ArrowLeft/Home/End seeking on encrypted voice waveform', async () => {
    const voiceMsg = makeMessage({
      id: 'voice-kb-1',
      contentType: 'audio',
      plaintextPayload: {
        v: 1,
        type: 'audio',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'obj-voice-kb',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 'h',
          mime: 'audio/webm',
          name: 'voice.webm',
          size: 6144,
          duration_sec: 20
        }
      }
    });

    const host = mountTestView(() => h(MediaMessageBubble, { message: voiceMsg }));
    const slider = host.querySelector('[data-testid="voice-waveform-slider"]') as HTMLElement;
    expect(slider).not.toBeNull();
    expect(slider.getAttribute('aria-valuenow')).toBe('0');

    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await nextTick();
    expect(slider.getAttribute('aria-valuenow')).toBe('10');

    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await nextTick();
    expect(slider.getAttribute('aria-valuenow')).toBe('100');

    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await nextTick();
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
  });

  it('inserts emoji at the exact cursor position in MessageComposer instead of appending only at the end', async () => {
    const draft = ref('Hello world');
    const host = mountTestView(() =>
      h(MessageComposer, {
        conversation: makeConversation(),
        draftText: draft.value,
        replyTarget: null,
        editingTarget: null,
        pendingFile: null,
        isPendingImage: false,
        isPendingVideo: false,
        pendingCaption: '',
        pendingViewOnce: false,
        pendingCompress: true,
        uploadingMedia: false,
        uploadProgress: 0,
        isRecording: false,
        voiceDurationSec: 0,
        uploadingVoice: false,
        selectionMode: false,
        selectedCount: 0,
        batchBusy: false,
        'onUpdate:draftText': (v: string) => {
          draft.value = v;
        }
      })
    );

    const textarea = host.querySelector('.composer-textarea') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    textarea.focus();
    textarea.setSelectionRange(6, 6);
    textarea.dispatchEvent(new Event('select'));

    // Click the first emoji button rendered inside EmojiPickerPanel
    const firstEmojiBtn = host.querySelector('.emoji-panel .emoji-cell') as HTMLButtonElement;
    expect(firstEmojiBtn).not.toBeNull();
    const chosenEmoji = (firstEmojiBtn.textContent || '').trim();
    firstEmojiBtn.click();
    await nextTick();

    expect(draft.value).toBe(`Hello ${chosenEmoji}world`);
  });

  it('supports Enter selection and Escape query clear inside EmojiPickerPanel search', async () => {
    const selected: string[] = [];
    const host = mountTestView(() =>
      h(EmojiPickerPanel, {
        onSelect: (em: string) => selected.push(em)
      })
    );

    const input = host.querySelector('[data-testid="emoji-search-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    input.value = 'fire';
    input.dispatchEvent(new Event('input'));
    await nextTick();

    expect(host.querySelector('[data-testid="emoji-search-results"]')).not.toBeNull();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();
    expect(selected.length).toBe(1);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(input.value).toBe('');
  });

  it('coexists online dot + verified shield on UserAvatar and renders video thumbnails in SessionDetailsDrawer', async () => {
    const videoMediaMsg = makeMessage({
      id: 'shared-vid-1',
      contentType: 'video',
      plaintextPayload: {
        v: 1,
        type: 'video',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'obj-vid-1',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 'h',
          mime: 'video/mp4',
          name: 'clip.mp4',
          size: 102400,
          duration_sec: 9,
          thumb_b64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
        }
      }
    });

    const store = createStore({
      state: () => ({}),
      getters: {
        peerRemark: () => () => '阿丽丝'
      },
      actions: {
        listSharedMedia: vi.fn().mockResolvedValue([videoMediaMsg]),
        setPeerRemark: vi.fn().mockResolvedValue(undefined)
      }
    });

    const host = mountTestView(
      () =>
        h('div', [
          h(UserAvatar, { name: 'Alice', seed: 88, size: 44, online: true, verified: true }),
          h(SessionDetailsDrawer, {
            modelValue: true,
            conversation: makeConversation({ safetyVerifiedDigits: '12345' }),
            isSavedMessages: false
          })
        ]),
      { store }
    );

    // UserAvatar must show BOTH online dot and verified shield simultaneously
    expect(host.querySelector('.avatar-online-dot')).not.toBeNull();
    expect(host.querySelector('.avatar-verified-badge.is-coexisting')).not.toBeNull();

    // Remark editor opens and closes cleanly on Escape
    const remarkTrigger = host.querySelector('[data-testid="peer-remark-trigger"]') as HTMLButtonElement;
    remarkTrigger.click();
    await nextTick();
    const remarkInput = host.querySelector('[data-testid="peer-remark-input"]') as HTMLInputElement;
    expect(remarkInput).not.toBeNull();
    remarkInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    await nextTick();
    expect(host.querySelector('[data-testid="peer-remark-input"]')).toBeNull();

    // Switch to Media tab -> Videos subtab and verify poster thumbnail renders
    const mediaTab = host.querySelector('[data-testid="drawer-tab-media"]') as HTMLButtonElement;
    mediaTab.click();
    await new Promise((r) => setTimeout(r, 40));
    await nextTick();
    const videoSubtab = host.querySelector('[data-testid="media-subtab-video"]') as HTMLButtonElement;
    expect(videoSubtab).not.toBeNull();
    videoSubtab.click();
    await nextTick();
    await Promise.resolve();
    await nextTick();
    expect(host.querySelector('[data-testid="shared-video-thumb"]')).not.toBeNull();
  });

  it('displays PIN length dots in PrivacySettingsDialog, tactile copy state in CryptoProofDialog, and 100% i18n parity', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined)
      },
      configurable: true
    });

    const proofMsg = makeMessage({
      cryptoProof: {
        envelopeType: 2,
        ciphertextPreview: 'Q2lwaGVyQ2hhdF9VMTYyX0VFMkVF',
        ciphertextBytes: 128,
        mediaSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      }
    });

    const host = mountTestView(() =>
      h('div', [
        h(PrivacySettingsDialog, { modelValue: true }),
        h(CryptoProofDialog, { modelValue: true, message: proofMsg })
      ])
    );

    const pinDots = host.querySelectorAll('[data-testid="pin-length-indicator"] .pin-len-dot');
    expect(pinDots.length).toBe(8);

    const copyBtn = host.querySelector('[data-testid="copy-cipher-btn"]') as HTMLButtonElement;
    expect(copyBtn).not.toBeNull();
    copyBtn.click();
    await Promise.resolve();
    await nextTick();
    expect(copyBtn.classList.contains('is-copied')).toBe(true);

    // 100% zh-CN / en-US key parity
    expect(collectLeafKeys(zhCN as unknown as Record<string, unknown>)).toEqual(
      collectLeafKeys(enUS as unknown as Record<string, unknown>)
    );
  });
});
