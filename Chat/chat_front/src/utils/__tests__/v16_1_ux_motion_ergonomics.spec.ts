import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App, type FunctionalComponent, type VNode } from 'vue';
import { createStore, type Store } from 'vuex';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import MessageList from '@/components/chat/MessageList.vue';
import ChatHeader from '@/components/chat/ChatHeader.vue';
import ForwardDialog from '@/components/ForwardDialog.vue';
import MediaLightbox from '@/components/MediaLightbox.vue';
import { computeSwipeReplyOffset, formatMessageQuoteSummary } from '@/utils/quoteSummary';
import type { ContactItem, LocalConversation } from '@/types/contact';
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
    peerId: 77,
    peerUsername: 'bob_cipher',
    peerNickname: 'Bob RawNick',
    remark: '老鲍勃(备注)',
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
    id: 'msg-1',
    serverMsgId: 'srv-1',
    peerId: 77,
    senderId: 77,
    direction: 'in',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: 'Hello gesture reply!',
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
const ElDropdownStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-dropdown-stub' }, [slots.default?.(), slots.dropdown?.()]);
const ElDropdownMenuStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-dropdown-menu-stub' }, slots.default?.());
const ElDropdownItemStub: FunctionalComponent = (_props, { slots }) =>
  h('button', { type: 'button', class: 'el-dropdown-item-stub' }, slots.default?.());

describe('V1.6.1 UX Ergonomics, Gesture Reply, Keyboard Flow & Motion Craft', () => {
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
    if (options?.stubs) {
      for (const [name, comp] of Object.entries(options.stubs)) {
        activeApp.component(name, comp);
      }
    }
    activeApp.mount(activeHost);
    return activeHost;
  }

  afterEach(() => {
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

  it('formats semantic media quote summaries without leaking raw technical filenames', () => {
    const t = i18n.global.t as (key: string, params?: Record<string, unknown>) => string;

    const voiceMsg = makeMessage({
      contentType: 'audio',
      plaintextPayload: {
        v: 1,
        type: 'audio',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'obj-voice',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 'h',
          mime: 'audio/webm',
          name: 'voice_1735451293842.webm',
          size: 8192,
          duration_sec: 12
        }
      }
    });
    const summary = formatMessageQuoteSummary(voiceMsg, t);
    expect(summary).not.toContain('voice_1735451293842.webm');
    expect(summary).toContain('0:12');

    const videoMsg = makeMessage({
      contentType: 'video',
      plaintextPayload: {
        v: 1,
        type: 'video',
        text: '海边日落',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'obj-vid',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 'h',
          mime: 'video/mp4',
          name: 'VID_9921.mp4',
          size: 102400,
          duration_sec: 8
        }
      }
    });
    const vidSummary = formatMessageQuoteSummary(videoMsg, t);
    expect(vidSummary).not.toContain('VID_9921.mp4');
    expect(vidSummary).toContain('0:08');
    expect(vidSummary).toContain('海边日落');
  });

  it('computes rubber-band Swipe-to-Reply damping and threshold arming accurately', () => {
    expect(computeSwipeReplyOffset(25)).toEqual({ offsetPx: 0, armed: false });
    expect(computeSwipeReplyOffset(-24)).toEqual({ offsetPx: -24, armed: false });
    const armed = computeSwipeReplyOffset(-45);
    expect(armed.armed).toBe(true);
    expect(armed.offsetPx).toBeLessThanOrEqual(-40);
    // Extreme swipe is smoothly clamped at -58px
    expect(computeSwipeReplyOffset(-300)).toEqual({ offsetPx: -58, armed: true });
  });

  it('emits reply on desktop double-click and mobile leftward Swipe-to-Reply, and renders local remark in quotes', async () => {
    const conv = makeConversation();
    const firstMsg = makeMessage({ id: 'msg-orig' });
    const replyMsg = makeMessage({
      id: 'msg-reply',
      direction: 'out',
      senderId: 1,
      replyToId: 'msg-orig',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'Got it!',
        reply_to: 'msg-orig',
        burn_ttl: 0,
        view_once: false
      }
    });

    const onReply = vi.fn();
    const host = mountTestView(() =>
      h(MessageList, {
        conversation: conv,
        messages: [firstMsg, replyMsg],
        currentUserId: 1,
        burnNowTick: Date.now(),
        hasMoreHistory: false,
        loadingOlder: false,
        highlightedMsgId: null,
        selectionMode: false,
        selectedIds: new Set<string>(),
        onReply
      })
    );
    await nextTick();

    // 1. Quoted author displays local remark ('老鲍勃(备注)') instead of raw nickname
    expect(host.querySelector('.quote-author')?.textContent).toBe('老鲍勃(备注)');

    // 2. Double-clicking text bubble triggers quick reply
    const wraps = host.querySelectorAll('[data-testid="msg-bubble-wrap"]');
    expect(wraps.length).toBe(2);
    wraps[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(onReply).toHaveBeenLastCalledWith(firstMsg);

    // 3. Leftward touch swipe beyond threshold arms and triggers reply on touchend
    wraps[1].dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        touches: [{ clientX: 220, clientY: 100 } as Touch]
      })
    );
    wraps[1].dispatchEvent(
      new TouchEvent('touchmove', {
        bubbles: true,
        cancelable: true,
        touches: [{ clientX: 155, clientY: 103 } as Touch]
      })
    );
    await nextTick();
    expect(host.querySelector('[data-testid="swipe-reply-badge"]')).not.toBeNull();

    wraps[1].dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
    await nextTick();
    expect(onReply).toHaveBeenCalledTimes(2);
    expect(onReply).toHaveBeenLastCalledWith(replyMsg);
  });

  it('opens SessionDetailsDrawer when clicking peer identity block in ChatHeader', async () => {
    const onOpenSafety = vi.fn();
    const host = mountTestView(
      () =>
        h(ChatHeader, {
          conversation: makeConversation(),
          peerInitial: 'B',
          statusSubtitle: 'Online',
          isPeerTyping: false,
          isPeerOnline: true,
          blocked: false,
          inChatSearchOpen: false,
          inChatSearchQuery: '',
          inChatMatchCount: 0,
          inChatMatchIndex: 0,
          onOpenSafety
        }),
      {
        stubs: {
          ElDropdown: ElDropdownStub,
          ElDropdownMenu: ElDropdownMenuStub,
          ElDropdownItem: ElDropdownItemStub
        }
      }
    );
    await nextTick();

    const trigger = host.querySelector('[data-testid="header-peer-profile-trigger"]');
    expect(trigger).not.toBeNull();
    trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onOpenSafety).toHaveBeenCalledTimes(1);
  });

  it('supports keyboard ArrowDown / Enter contact selection in ForwardDialog', async () => {
    const contacts: ContactItem[] = [
      {
        peer_id: 201,
        username: 'alice_sec',
        nickname: 'Alice',
        avatar_url: '',
        bio: '',
        status: 1,
        created_at: new Date().toISOString()
      },
      {
        peer_id: 202,
        username: 'charlie_sec',
        nickname: 'Charlie',
        avatar_url: '',
        bio: '',
        status: 1,
        created_at: new Date().toISOString()
      }
    ];
    const mockStore = createStore({
      state: () => ({
        user: { id: 1, username: 'me_user', nickname: 'Me' },
        contacts
      }),
      getters: {
        currentUser: (s) => s.user,
        peerRemark: () => () => ''
      }
    });

    const onSelect = vi.fn();
    const host = mountTestView(() => h(ForwardDialog, { modelValue: true, onSelect }), {
      store: mockStore,
      stubs: { ElDialog: ElDialogStub }
    });
    await nextTick();

    const input = host.querySelector('[data-testid="forward-search-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    // Index 0 = Saved Messages, ArrowDown -> Index 1 (Alice), ArrowDown -> Index 2 (Charlie), Enter -> selects Charlie
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ peer_id: 202 }));
  });

  it('supports zoomed pointer drag panning and keyboard 0 reset in MediaLightbox', async () => {
    const host = mountTestView(() =>
      h(MediaLightbox, {
        visible: true,
        imageUrl: 'blob:http://localhost/test-img',
        fileName: 'diagram.png',
        viewOnce: false
      })
    );
    await nextTick();

    const img = host.querySelector('[data-testid="lightbox-image"]') as HTMLImageElement;
    expect(img).not.toBeNull();

    // Double-click zooms to 200%
    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    expect(host.querySelector('[data-testid="lightbox-zoom-label"]')?.textContent?.trim()).toBe('200%');

    // Drag pan while zoomed
    img.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 200, bubbles: true }));
    img.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 260, clientY: 235, bubbles: true }));
    img.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
    await nextTick();
    expect(img.style.transform).toContain('translate3d(60px, 35px, 0) scale(2)');

    // Pressing '0' resets both zoom and pan
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }));
    await nextTick();
    expect(img.style.transform).toBe('scale(1)');
  });

  it('maintains 100% bilingual key parity between zh-CN and en-US', () => {
    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
  });
});
