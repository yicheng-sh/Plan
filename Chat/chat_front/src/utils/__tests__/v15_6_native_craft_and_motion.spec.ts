import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App, type FunctionalComponent } from 'vue';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import MessageList from '@/components/chat/MessageList.vue';
import MediaMessageBubble from '@/components/MediaMessageBubble.vue';
import EmojiPickerPanel from '@/components/chat/EmojiPickerPanel.vue';
import SettingsDialog from '@/components/SettingsDialog.vue';
import PrivacyOverlay from '@/components/PrivacyOverlay.vue';
import LoginView from '@/views/LoginView.vue';
import * as authApi from '@/api/auth';
import { usePrivacyGuard } from '@/composables/usePrivacyGuard';
import { createStore } from 'vuex';
import { createMemoryHistory, createRouter } from 'vue-router';
import {
  clearRecentEmojis,
  EMOJI_CATALOG,
  EMOJI_CATEGORIES,
  loadRecentEmojis,
  recordRecentEmoji,
  searchEmojis
} from '@/utils/emojiCatalog';
import {
  hasMediaObjectUrl,
  registerMediaObjectUrl,
  revokeAllMediaObjectUrls
} from '@/utils/mediaUrlRegistry';
import { handleContextMenuKeydown } from '@/utils/menuKeyboardNav';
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

function makeConversation(peerId = 2): LocalConversation {
  return {
    peerId,
    peerUsername: 'lin_wei',
    peerNickname: 'Lin Wei',
    peerAvatar: '',
    lastMsgPreview: '',
    lastMsgAt: Date.now(),
    unreadCount: 0,
    pinned: false,
    muted: false,
    burnTtlSeconds: 0
  };
}

const ElProgressStub: FunctionalComponent = () => h('div', { class: 'el-progress-stub' });
const ElRadioGroupStub: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'el-radio-group-stub' }, slots.default?.());
const ElRadioButtonStub: FunctionalComponent = (_props, { slots }) =>
  h('button', { type: 'button', class: 'el-radio-button-stub' }, slots.default?.());
const ElSwitchStub: FunctionalComponent = (_props, { attrs }) =>
  h('input', { type: 'checkbox', class: 'el-switch-stub', ...attrs });
const ElButtonStub: FunctionalComponent = (_props, { slots, attrs }) =>
  h('button', { type: 'button', class: 'el-button-stub', ...attrs }, slots.default?.());

const EmptyRouteView: FunctionalComponent = () => h('div');
EmptyRouteView.displayName = 'EmptyRouteView';

function registerElementStubs(app: App): void {
  app.component('ElProgress', ElProgressStub);
  app.component('ElRadioGroup', ElRadioGroupStub);
  app.component('ElRadioButton', ElRadioButtonStub);
  app.component('ElSwitch', ElSwitchStub);
  app.component('ElButton', ElButtonStub);
}

function makeMessage(overrides: Partial<LocalMessage> & { id: string; createdAt: number }): LocalMessage {
  return {
    serverMsgId: `srv_${overrides.id}`,
    peerId: 2,
    senderId: overrides.direction === 'in' ? 2 : 1,
    direction: 'out',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: '好',
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: 'read',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    ...overrides
  };
}

describe('Flagship Native-IM Craftsmanship & Motion Regression Suite', () => {
  const mountedApps: Array<{ unmount: () => void; el: HTMLElement }> = [];

  afterEach(() => {
    for (const item of mountedApps.splice(0)) {
      item.unmount();
      item.el.remove();
    }
    revokeAllMediaObjectUrls();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('Test 1: renders centered 820px reading column, inline text timestamp spacer, and burst quiet-meta de-noising', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const base = 1_700_000_000_000;
    const messages: LocalMessage[] = [
      makeMessage({ id: 'b1', direction: 'in', createdAt: base + 1000 }),
      makeMessage({ id: 'b2', direction: 'in', createdAt: base + 4000, burnTtlSeconds: 10 }),
      makeMessage({ id: 'b3', direction: 'in', createdAt: base + 8000 }),
      makeMessage({ id: 'out_short', direction: 'out', createdAt: base + 20000 })
    ];

    const app = createApp(() =>
      h(MessageList, {
        conversation: makeConversation(2),
        messages,
        currentUserId: 1,
        burnNowTick: base + 25000,
        hasMoreHistory: false,
        loadingOlder: false,
        highlightedMsgId: null,
        selectionMode: false,
        selectedIds: new Set<string>()
      })
    );
    app.use(i18n);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    // Centered reading column exists
    const stream = mountEl.querySelector('[data-testid="message-reading-column"]');
    expect(stream).toBeTruthy();

    const rows = Array.from(mountEl.querySelectorAll('.msg-row'));
    expect(rows).toHaveLength(4);

    // Row 0: non-last in burst without urgent meta -> is-quiet-meta
    expect(rows[0].classList.contains('is-quiet-meta')).toBe(true);
    // Row 1: non-last in burst BUT has burnTtlSeconds > 0 -> NOT quiet-meta (must always show burn timer)
    expect(rows[1].classList.contains('is-quiet-meta')).toBe(false);
    // Row 2: last in burst -> NOT quiet-meta
    expect(rows[2].classList.contains('is-quiet-meta')).toBe(false);
    // Row 3: standalone short outgoing message -> inline meta flow enabled with spacer
    const outBubble = rows[3].querySelector('.msg-bubble');
    expect(outBubble?.classList.contains('is-inline-meta')).toBe(true);
    expect(rows[3].querySelector('.msg-meta-spacer')).toBeTruthy();
  });

  it('Test 2: frameless image bubble hides raw filename clutter and reacts to decrypted ObjectURL registration', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const imgMsg = makeMessage({
      id: 'img_frameless_1',
      createdAt: Date.now(),
      contentType: 'image',
      plaintextPayload: {
        v: 1,
        type: 'image',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'obj_1',
          file_key_b64: 'key',
          iv_b64: 'iv',
          sha256: 'sha',
          mime: 'image/png',
          name: 'IMG_9921_RAW_TECH_NAME.png',
          size: 245760
        }
      }
    });

    const app = createApp(() =>
      h(MessageList, {
        conversation: makeConversation(2),
        messages: [imgMsg],
        currentUserId: 1,
        burnNowTick: Date.now(),
        hasMoreHistory: false,
        loadingOlder: false,
        highlightedMsgId: null,
        selectionMode: false,
        selectedIds: new Set<string>()
      })
    );
    app.use(i18n);
    registerElementStubs(app);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    const bubble = mountEl.querySelector('.msg-bubble');
    expect(bubble?.classList.contains('is-image-bubble')).toBe(true);
    expect(bubble?.classList.contains('is-image-loaded')).toBe(false);
    expect(mountEl.querySelector('[data-testid="encrypted-image-placeholder"]')).toBeTruthy();

    // Register decrypted ObjectURL -> bubble reactively switches to is-image-loaded
    registerMediaObjectUrl('img_frameless_1', 'blob:http://localhost/fake-photo');
    expect(hasMediaObjectUrl('img_frameless_1')).toBe(true);
    await nextTick();
    expect(bubble?.classList.contains('is-image-loaded')).toBe(true);

    // Mount MediaMessageBubble directly with registered ObjectURL: zero technical filename printed
    const mediaEl = document.createElement('div');
    document.body.appendChild(mediaEl);
    const mediaApp = createApp(() => h(MediaMessageBubble, { message: imgMsg }));
    mediaApp.use(i18n);
    registerElementStubs(mediaApp);
    mediaApp.mount(mediaEl);
    mountedApps.push({ unmount: () => mediaApp.unmount(), el: mediaEl });
    await nextTick();

    expect(mediaEl.querySelector('[data-testid="frameless-image-preview"]')).toBeTruthy();
    expect(mediaEl.textContent).not.toContain('IMG_9921_RAW_TECH_NAME.png');
  });

  it('Test 3: EmojiPickerPanel supports 6 categories, bilingual zh/en search, and persistent recent history', async () => {
    expect(EMOJI_CATEGORIES).toHaveLength(6);
    expect(EMOJI_CATALOG.length).toBeGreaterThanOrEqual(180);

    // Bilingual search works in both Chinese and English
    const zhHits = searchEmojis('盾牌');
    expect(zhHits.some((e) => e.emoji === '🛡️')).toBe(true);
    const enHits = searchEmojis('rocket');
    expect(enHits.some((e) => e.emoji === '🚀')).toBe(true);

    // Persistent recent emojis deduplicate and cap cleanly
    recordRecentEmoji('🔥');
    recordRecentEmoji('❤️');
    recordRecentEmoji('🔥');
    expect(loadRecentEmojis()).toEqual(['🔥', '❤️']);

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const picked: string[] = [];
    const app = createApp(() =>
      h(EmojiPickerPanel, {
        onSelect: (em: string) => picked.push(em)
      })
    );
    app.use(i18n);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    // Recent section renders initially
    expect(mountEl.querySelector('[data-testid="emoji-section-recent"]')).toBeTruthy();

    // Search input filters live
    const searchInput = mountEl.querySelector('[data-testid="emoji-search-input"]') as HTMLInputElement;
    searchInput.value = '点赞';
    searchInput.dispatchEvent(new Event('input'));
    await nextTick();

    const resultCells = Array.from(
      mountEl.querySelectorAll('[data-testid="emoji-search-results"] .emoji-cell')
    );
    expect(resultCells.length).toBeGreaterThan(0);
    expect(resultCells[0].textContent).toBe('👍');
    (resultCells[0] as HTMLButtonElement).click();
    await nextTick();

    expect(picked).toEqual(['👍']);
    expect(loadRecentEmojis()[0]).toBe('👍');

    clearRecentEmojis();
    expect(loadRecentEmojis()).toEqual([]);
  });

  it('Test 4: custom context menus support ArrowDown / ArrowUp / Home / End / Escape keyboard navigation', () => {
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.tabIndex = -1;
    const btn1 = document.createElement('button');
    btn1.setAttribute('role', 'menuitem');
    const btn2 = document.createElement('button');
    btn2.setAttribute('role', 'menuitem');
    const btn3 = document.createElement('button');
    btn3.setAttribute('role', 'menuitem');
    menu.append(btn1, btn2, btn3);
    document.body.appendChild(menu);

    let closed = false;
    const onClose = () => {
      closed = true;
    };

    try {
      menu.focus();
      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }), menu, onClose);
      expect(document.activeElement).toBe(btn1);

      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }), menu, onClose);
      expect(document.activeElement).toBe(btn2);

      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'End' }), menu, onClose);
      expect(document.activeElement).toBe(btn3);

      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }), menu, onClose);
      expect(document.activeElement).toBe(btn1);

      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'ArrowUp' }), menu, onClose);
      expect(document.activeElement).toBe(btn3);

      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'Home' }), menu, onClose);
      expect(document.activeElement).toBe(btn1);

      handleContextMenuKeydown(new KeyboardEvent('keydown', { key: 'Escape' }), menu, onClose);
      expect(closed).toBe(true);
    } finally {
      menu.remove();
    }
  });

  it('Test 5: zh-CN and en-US maintain 100% key parity including emojiPicker and short mobile placeholder', () => {
    expect(zhCN.chat.composerPlaceholderShort.length).toBeGreaterThan(0);
    expect(enUS.chat.composerPlaceholderShort.length).toBeGreaterThan(0);
    expect(Object.keys(zhCN.emojiPicker)).toEqual(Object.keys(enUS.emojiPicker));

    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(enKeys).toEqual(zhKeys);
  });

  it('Test 6: MediaMessageBubble renders compact voice bubble, PDF extension document card, and confidential view-once capsule', async () => {
    const now = Date.now();
    const audioMsg = makeMessage({
      id: 'voice_1',
      createdAt: now,
      contentType: 'audio',
      plaintextPayload: {
        v: 1,
        type: 'audio',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'voice_obj',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 's',
          mime: 'audio/webm',
          name: 'voice.webm',
          size: 12800,
          duration_sec: 14
        }
      }
    });
    const fileMsg = makeMessage({
      id: 'doc_1',
      createdAt: now + 1000,
      contentType: 'file',
      plaintextPayload: {
        v: 1,
        type: 'file',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: false,
        media: {
          object_key: 'doc_obj',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 's',
          mime: 'application/pdf',
          name: 'Security_Audit_2026.pdf',
          size: 512000
        }
      }
    });
    const viewOnceMsg = makeMessage({
      id: 'vo_1',
      direction: 'in',
      createdAt: now + 2000,
      contentType: 'image',
      isViewOnce: true,
      viewOnceConsumed: false,
      plaintextPayload: {
        v: 1,
        type: 'image',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: true,
        media: {
          object_key: 'vo_obj',
          file_key_b64: 'k',
          iv_b64: 'i',
          sha256: 's',
          mime: 'image/png',
          name: 'secret.png',
          size: 64000
        }
      }
    });

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const app = createApp(() =>
      h(MessageList, {
        conversation: makeConversation(2),
        messages: [audioMsg, fileMsg, viewOnceMsg],
        currentUserId: 1,
        burnNowTick: now + 5000,
        hasMoreHistory: false,
        loadingOlder: false,
        highlightedMsgId: null,
        selectionMode: false,
        selectedIds: new Set<string>()
      })
    );
    app.use(i18n);
    registerElementStubs(app);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    // Voice bubble applies compact 2-band class
    const bubbles = Array.from(mountEl.querySelectorAll('.msg-bubble'));
    expect(bubbles[0]?.classList.contains('is-voice-bubble')).toBe(true);
    expect(mountEl.querySelector('.voice-card')).toBeTruthy();

    // File bubble renders Telegram-style document card with dynamic uppercase PDF badge & circular download button
    const fileCard = mountEl.querySelector('[data-testid="encrypted-file-card"]');
    expect(fileCard).toBeTruthy();
    expect(fileCard?.querySelector('.file-ext-tag')?.textContent?.trim()).toBe('PDF');
    expect(fileCard?.querySelector('[data-testid="file-download-btn"]')).toBeTruthy();

    // View-once renders confidential capsule button
    expect(mountEl.querySelector('.view-once-btn')).toBeTruthy();
  });

  it('Test 7: SettingsDialog groups theme and language into unified appearance-settings-card', async () => {
    const ElDialogStub: FunctionalComponent<{ modelValue?: boolean }> = (props, { slots, attrs }) =>
      (props.modelValue ?? attrs.modelValue ?? attrs['model-value'])
        ? h('div', { class: 'dialog-stub' }, slots.default?.())
        : null;
    const store = createStore({
      state: () => ({
        contacts: [],
        conversations: []
      }),
      getters: {
        currentUser: () => ({ id: 1, username: 'alice', nickname: 'Alice' })
      }
    });

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const app = createApp(() => h(SettingsDialog, { modelValue: true }));
    app.use(i18n);
    app.use(store);
    registerElementStubs(app);
    app.component('ElDialog', ElDialogStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    const appearanceCard = mountEl.querySelector('[data-testid="appearance-settings-card"]');
    expect(appearanceCard).toBeTruthy();
    expect(appearanceCard?.querySelectorAll('.appearance-row').length).toBe(3);
    expect(mountEl.querySelector('[data-testid="export-history-btn"]')).toBeTruthy();
    expect(mountEl.querySelector('[data-testid="import-history-btn"]')).toBeTruthy();
  });

  it('Test 8: PrivacyOverlay lights up live PIN progress dots matching entered digits', async () => {
    const guard = usePrivacyGuard(false);
    await guard.enableAppLock('2580', 0);
    guard.lockNow();

    const ElInputStub: FunctionalComponent<{ modelValue?: string }> = (props, { emit }) =>
      h('input', {
        'data-testid': 'pin-input-stub',
        value: props.modelValue ?? '',
        onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
      });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: EmptyRouteView },
        { path: '/login', name: 'login', component: EmptyRouteView }
      ]
    });
    const store = createStore({ state: () => ({}), actions: { logout: vi.fn() } });

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const app = createApp(PrivacyOverlay);
    app.use(i18n);
    app.use(store);
    app.use(router);
    registerElementStubs(app);
    app.component('ElInput', ElInputStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    const dotsRow = mountEl.querySelector('[data-testid="pin-dots-row"]');
    expect(dotsRow).toBeTruthy();
    expect(dotsRow?.querySelectorAll('.pin-dot').length).toBe(8);
    expect(dotsRow?.querySelectorAll('.pin-dot.is-filled').length).toBe(0);

    const inputEl = mountEl.querySelector('[data-testid="pin-input-stub"]') as HTMLInputElement;
    inputEl.value = '258';
    inputEl.dispatchEvent(new Event('input'));
    await nextTick();

    expect(dotsRow?.querySelectorAll('.pin-dot.is-filled').length).toBe(3);
    guard.disableAppLock();
  });

  it('Test 9: LoginView server capsule auto-expands on probe error and still allows manual collapse', async () => {
    vi.spyOn(authApi, 'probeServerHealth').mockRejectedValue(new Error('unreachable'));

    const ElFormStub: FunctionalComponent = (_props, { slots }) => h('form', slots.default?.());
    const ElFormItemStub: FunctionalComponent = (_props, { slots }) => h('div', slots.default?.());
    const ElTabsStub: FunctionalComponent = (_props, { slots }) => h('div', slots.default?.());
    const ElTabPaneStub: FunctionalComponent = (_props, { slots }) => h('div', slots.default?.());
    const ElAlertStub: FunctionalComponent = () => h('div');
    const ElInputStub: FunctionalComponent<{ modelValue?: string }> = (props, { emit }) =>
      h('input', {
        value: props.modelValue ?? '',
        onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
      });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: EmptyRouteView },
        { path: '/login', name: 'login', component: EmptyRouteView }
      ]
    });
    const store = createStore({
      state: () => ({ serverUrl: 'https://chat.example.com' }),
      actions: {
        updateServerUrl: (_ctx, url: string) => url
      }
    });

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const app = createApp(LoginView);
    app.use(i18n);
    app.use(store);
    app.use(router);
    registerElementStubs(app);
    app.component('ElForm', ElFormStub);
    app.component('ElFormItem', ElFormItemStub);
    app.component('ElTabs', ElTabsStub);
    app.component('ElTabPane', ElTabPaneStub);
    app.component('ElAlert', ElAlertStub);
    app.component('ElInput', ElInputStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });

    // Flush async store.dispatch + probeServerHealth rejection -> watch auto-expands capsule
    await new Promise((resolve) => setTimeout(resolve, 20));
    await nextTick();

    const toggleBtn = mountEl.querySelector('[data-testid="server-capsule-toggle"]') as HTMLButtonElement;
    expect(toggleBtn).toBeTruthy();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(mountEl.querySelector('.server-fold-body')).toBeTruthy();

    // User manually clicks capsule to collapse even while healthState === 'error'
    toggleBtn.click();
    await nextTick();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
  });
});
