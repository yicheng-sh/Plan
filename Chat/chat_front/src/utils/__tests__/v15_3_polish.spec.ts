import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, type FunctionalComponent } from 'vue';
import { createStore } from 'vuex';
import { createMemoryHistory, createRouter } from 'vue-router';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import MessageList from '@/components/chat/MessageList.vue';
import PrivacyOverlay from '@/components/PrivacyOverlay.vue';
import MediaLightbox from '@/components/MediaLightbox.vue';
import { useTheme } from '@/composables/useTheme';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import type { LocalConversation } from '@/types/contact';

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

const ElInputStub: FunctionalComponent<{
  modelValue?: string;
  disabled?: boolean;
  placeholder?: string;
}> = (props, { emit }) =>
  h('input', {
    'data-testid': 'stub-pin-input',
    value: props.modelValue ?? '',
    disabled: props.disabled,
    placeholder: props.placeholder,
    onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
  });

const ElButtonStub: FunctionalComponent<{ disabled?: boolean }> = (props, { slots, attrs }) =>
  h(
    'button',
    {
      type: 'button',
      'data-testid': 'stub-unlock-btn',
      disabled: props.disabled,
      onClick: attrs.onClick
    },
    slots.default ? slots.default() : []
  );

describe('V1.5.3 UI animation & experience polish regression suite', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    document.documentElement.classList.remove('theme-transitioning');
    localStorage.clear();
  });

  it('Test 1: MessageList renders typing-indicator-bubble iff isPeerTyping is true', async () => {
    const conv: LocalConversation = {
      peerId: 42,
      peerUsername: 'bob',
      peerNickname: 'Bob',
      peerAvatar: '',
      pinned: false,
      muted: false,
      unreadCount: 0,
      lastMsgPreview: '',
      lastMsgAt: Date.now(),
      burnTtlSeconds: 0
    };
    const typingRef = ref(false);

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const MessageListHost: FunctionalComponent = () =>
      h(MessageList, {
        conversation: conv,
        messages: [],
        currentUserId: 1,
        burnNowTick: Date.now(),
        hasMoreHistory: false,
        loadingOlder: false,
        highlightedMsgId: null,
        selectionMode: false,
        selectedIds: new Set<string>(),
        isSavedMessages: false,
        isPeerTyping: typingRef.value
      });
    const app = createApp(MessageListHost);
    app.use(i18n);
    app.mount(mountEl);
    await nextTick();

    // Initially false: typing bubble is NOT rendered
    expect(mountEl.querySelector('[data-testid="typing-indicator-bubble"]')).toBeNull();

    // Becomes true: typing bubble renders with 3 animated dots
    typingRef.value = true;
    await nextTick();
    const bubble = mountEl.querySelector('[data-testid="typing-indicator-bubble"]');
    expect(bubble).not.toBeNull();
    expect(bubble?.querySelectorAll('.typing-dot').length).toBe(3);

    // Becomes false: triggers leave transition
    typingRef.value = false;
    await nextTick();
    const leavingEl = mountEl.querySelector('[data-testid="typing-indicator-bubble"]');
    if (leavingEl) {
      expect(leavingEl.classList.contains('typing-pop-leave-active')).toBe(true);
    }

    app.unmount();

    // Saved Messages never renders typing bubble even when isPeerTyping is true
    const savedMountEl = document.createElement('div');
    document.body.appendChild(savedMountEl);
    const SavedMessageListHost: FunctionalComponent = () =>
      h(MessageList, {
        conversation: conv,
        messages: [],
        currentUserId: 1,
        burnNowTick: Date.now(),
        hasMoreHistory: false,
        loadingOlder: false,
        highlightedMsgId: null,
        selectionMode: false,
        selectedIds: new Set<string>(),
        isSavedMessages: true,
        isPeerTyping: true
      });
    const savedApp = createApp(SavedMessageListHost);
    savedApp.use(i18n);
    savedApp.mount(savedMountEl);
    await nextTick();
    expect(savedMountEl.querySelector('[data-testid="typing-indicator-bubble"]')).toBeNull();
    savedApp.unmount();
  });

  it('Test 2: PrivacyOverlay triggers card shake class and error message on wrong PIN', async () => {
    const guard = usePrivacyGuard(false);
    await guard.enableAppLock('1234', 0);
    guard.lockNow();
    expect(guard.isLocked.value).toBe(true);

    const mockStore = createStore({
      state: () => ({}),
      actions: {
        logout: vi.fn()
      }
    });
    const EmptyRouteView = defineComponent({
      name: 'EmptyRouteView',
      render: () => h('div')
    });
    const mockRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: EmptyRouteView },
        { path: '/login', name: 'login', component: EmptyRouteView }
      ]
    });

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const app = createApp(PrivacyOverlay);
    app.use(i18n);
    app.use(mockStore);
    app.use(mockRouter);
    app.component('ElInput', ElInputStub);
    app.component('ElButton', ElButtonStub);
    app.mount(mountEl);
    await nextTick();

    const inputEl = mountEl.querySelector('[data-testid="stub-pin-input"]') as HTMLInputElement | null;
    const unlockBtn = mountEl.querySelector('[data-testid="stub-unlock-btn"]') as HTMLButtonElement | null;
    expect(inputEl).not.toBeNull();
    expect(unlockBtn).not.toBeNull();

    if (inputEl) {
      inputEl.value = '9999';
      inputEl.dispatchEvent(new Event('input'));
    }
    await nextTick();
    unlockBtn?.click();

    // Wait for PBKDF2 async verification to complete and update reactive state
    await vi.waitFor(() => {
      const card = mountEl.querySelector('[data-testid="privacy-lock-card"]');
      const errEl = mountEl.querySelector('.unlock-error');
      expect(card?.classList.contains('is-shaking')).toBe(true);
      expect(errEl?.textContent?.trim().length).toBeGreaterThan(0);
    });

    guard.disableAppLock();
    guard.resetOnLogout();
    app.unmount();
  });

  it('Test 3: MediaLightbox toggles zoom between 100% and 200% on image double-click', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const LightboxHost: FunctionalComponent = () =>
      h(MediaLightbox, {
        visible: true,
        imageUrl: 'blob:https://localhost/test-preview',
        fileName: 'cipher.png',
        viewOnce: false
      });
    const app = createApp(LightboxHost);
    app.use(i18n);
    app.mount(mountEl);
    await nextTick();

    const imgEl = mountEl.querySelector('[data-testid="lightbox-image"]') as HTMLImageElement | null;
    const labelEl = mountEl.querySelector('[data-testid="lightbox-zoom-label"]') as HTMLButtonElement | null;
    expect(imgEl).not.toBeNull();
    expect(labelEl?.textContent?.trim()).toBe('100%');
    expect(imgEl?.style.transform).toBe('scale(1)');

    imgEl?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    expect(labelEl?.textContent?.trim()).toBe('200%');
    expect(imgEl?.style.transform).toBe('scale(2)');

    imgEl?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    expect(labelEl?.textContent?.trim()).toBe('100%');
    expect(imgEl?.style.transform).toBe('scale(1)');

    app.unmount();
  });

  it('Test 4: useTheme adds .theme-transitioning on switch and removes it after timeout', () => {
    vi.useFakeTimers();
    const { setThemeMode } = useTheme();

    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false);

    setThemeMode('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(true);

    vi.advanceTimersByTime(259);
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(true);

    vi.advanceTimersByTime(2);
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false);
  });

  it('Test 5: zh-CN.ts and en-US.ts have 100% identical i18n key sets', () => {
    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
  });
});
