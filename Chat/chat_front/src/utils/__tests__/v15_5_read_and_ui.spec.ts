import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type FunctionalComponent } from 'vue';
import { createStore } from 'vuex';
import { canMarkConversationAsRead } from '@/utils/readVisibility';
import { store } from '@/store/index';
import { getConversationDAO } from '@/db/conversationDao';
import { getMessageDAO } from '@/db/messageDao';
import { deleteChatLocalDB } from '@/db/index';
import { chatWSClient } from '@/ws/wsClient';
import * as cryptoIndex from '@/crypto/index';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import MessageComposer from '@/components/chat/MessageComposer.vue';
import MessageList from '@/components/chat/MessageList.vue';
import ConversationSidebar from '@/components/ConversationSidebar.vue';
import ForwardDialog from '@/components/ForwardDialog.vue';
import { CONTACT_STATUS_NORMAL, type ContactItem, type LocalConversation } from '@/types/contact';
import type { LocalMessage, MessagePlaintext, PeerPresence } from '@/types/message';

const originalVisibilityDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');

function setMockVisibilityState(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  });
}

function restoreVisibilityState(): void {
  if (originalVisibilityDesc) {
    Object.defineProperty(document, 'visibilityState', originalVisibilityDesc);
  } else {
    delete (document as unknown as Record<string, unknown>).visibilityState;
  }
}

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

const PassthroughSlotStub: FunctionalComponent = (_props, { slots }) =>
  h('div', {}, [slots.reference?.(), slots.default?.(), slots.dropdown?.()]);

const ElDialogStub: FunctionalComponent = (_props, { attrs, slots }) =>
  (attrs.modelValue ?? attrs['model-value'])
    ? h('div', { 'data-testid': 'stub-dialog' }, slots.default ? slots.default() : [])
    : null;

const ElButtonStub: FunctionalComponent = (_props, { attrs, slots }) =>
  h(
    'button',
    { type: 'button', disabled: Boolean(attrs.disabled), onClick: attrs.onClick },
    slots.default ? slots.default() : []
  );

function makeConversation(overrides: Partial<LocalConversation> & { peerId: number }): LocalConversation {
  return {
    peerUsername: `user_${overrides.peerId}`,
    peerNickname: `User ${overrides.peerId}`,
    peerAvatar: '',
    lastMsgPreview: 'Hello',
    lastMsgAt: Date.now(),
    unreadCount: 0,
    pinned: false,
    muted: false,
    burnTtlSeconds: 0,
    ...overrides
  };
}

function makeMessage(overrides: Partial<LocalMessage> & { id: string; peerId: number }): LocalMessage {
  return {
    serverMsgId: `srv_${overrides.id}`,
    senderId: overrides.direction === 'in' ? overrides.peerId : 1,
    direction: 'out',
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: `text-${overrides.id}`,
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: 'sent',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    createdAt: Date.now(),
    ...overrides
  };
}

describe('V1.5.5 Read Receipt Guard, IME Composer, Hover Bar & UI Regression Suite', () => {
  const mountedApps: Array<{ unmount: () => void; el: HTMLElement }> = [];
  const createdUserIds = new Set<number>();

  afterEach(async () => {
    for (const item of mountedApps.splice(0)) {
      item.unmount();
      item.el.remove();
    }
    vi.restoreAllMocks();
    restoreVisibilityState();
    store.commit('CLEAR_SESSION');
    store.commit('SET_INITIALIZED', false);
    for (const uid of createdUserIds) {
      await deleteChatLocalDB(uid);
    }
    createdUserIds.clear();
  });

  it('Test 1: canMarkConversationAsRead strictly enforces visibilityState and privacy lock matrix', () => {
    setMockVisibilityState('visible');
    expect(canMarkConversationAsRead(false)).toBe(true);
    expect(canMarkConversationAsRead(true)).toBe(false);

    setMockVisibilityState('hidden');
    expect(canMarkConversationAsRead(false)).toBe(false);
    expect(canMarkConversationAsRead(true)).toBe(false);
  });

  it('Test 2: background incoming message does not send msg_read or arm burn; returning visible syncs read receipt', async () => {
    const myId = 701;
    const peerId = 702;
    createdUserIds.add(myId);

    store.commit('SET_USER', {
      id: myId,
      username: 'alice_v155',
      nickname: 'Alice',
      avatar_url: '',
      bio: '',
      hide_online: false,
      hide_read_receipt: false,
      allow_search_by_username: true
    });
    store.commit('SET_ACTIVE_PEER_ID', peerId);

    const convDAO = getConversationDAO(myId);
    await convDAO.upsertFromContact({
      peer_id: peerId,
      username: 'bob_v155',
      nickname: 'Bob',
      avatar_url: '',
      bio: '',
      status: CONTACT_STATUS_NORMAL,
      created_at: new Date().toISOString()
    });
    store.commit('SET_CONVERSATIONS', await convDAO.listSorted());

    const decrypted: MessagePlaintext = {
      v: 1,
      type: 'text',
      text: 'Secret while tab is hidden',
      reply_to: null,
      burn_ttl: 5,
      view_once: false
    };
    vi.spyOn(cryptoIndex, 'getCryptoProvider').mockReturnValue({
      decrypt: vi.fn(async () => decrypted)
    } as unknown as ReturnType<typeof cryptoIndex.getCryptoProvider>);

    const sendAckSpy = vi.spyOn(chatWSClient, 'sendAck').mockImplementation(() => true);
    const sendReadSpy = vi.spyOn(chatWSClient, 'sendRead').mockImplementation(() => true);

    setMockVisibilityState('hidden');
    await store.dispatch('handleIncomingDeliver', {
      server_msg_id: 'srv_bg_1',
      client_msg_id: 'msg_bg_1',
      from_user_id: peerId,
      envelope_type: 2,
      ciphertext: 'ZmFrZV9jaXBoZXI=',
      created_at: Date.now()
    });

    expect(sendAckSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        client_msg_id: 'msg_bg_1',
        ack_type: 'client_delivered'
      })
    );
    expect(sendReadSpy).not.toHaveBeenCalled();

    const hiddenConv = await convDAO.getByPeerId(peerId);
    expect(hiddenConv?.unreadCount).toBe(1);
    expect(store.state.firstUnreadMsgIdByPeer[peerId]).toBe('msg_bg_1');

    const msgDAO = getMessageDAO(myId);
    const storedHidden = await msgDAO.getById('msg_bg_1');
    expect(storedHidden?.burnAt).toBeNull();

    // User switches back to foreground tab -> syncActiveConversationReadState clears unread and sends read receipt
    setMockVisibilityState('visible');
    await store.dispatch('syncActiveConversationReadState');

    const visibleConv = await convDAO.getByPeerId(peerId);
    expect(visibleConv?.unreadCount).toBe(0);
    expect(sendReadSpy).toHaveBeenCalledTimes(1);
    expect(sendReadSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        peer_id: peerId,
        up_to_msg_id: 'msg_bg_1',
        force_burn_sync: true
      })
    );

    const storedAfterRead = await msgDAO.getById('msg_bg_1');
    expect(storedAfterRead?.burnAt).not.toBeNull();
  });

  it('Test 3: MessageComposer ignores Enter during IME composition & Safari window, emits once after, and clears DOM', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const draft = ref('你好');
    const onSend = vi.fn();
    const exposedComposer = ref<{ clearTextarea: () => void } | null>(null);

    const Host: FunctionalComponent = () =>
      h(MessageComposer, {
        ref: (inst: unknown) => {
          exposedComposer.value = inst as { clearTextarea: () => void } | null;
        },
        conversation: makeConversation({ peerId: 2 }),
        draftText: draft.value,
        replyTarget: null,
        editingTarget: null,
        pendingFile: null,
        isPendingImage: false,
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
        },
        onSend
      });

    const app = createApp(Host);
    app.use(i18n);
    app.component('ElPopover', PassthroughSlotStub);
    app.component('ElDropdown', PassthroughSlotStub);
    app.component('ElDropdownMenu', PassthroughSlotStub);
    app.component('ElDropdownItem', PassthroughSlotStub);
    app.component('ElButton', ElButtonStub);
    app.component('ElCheckbox', PassthroughSlotStub);
    app.component('ElProgress', PassthroughSlotStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    const textarea = mountEl.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();

    let fakeNow = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    // During IME composition: Enter MUST NOT send
    textarea.dispatchEvent(new Event('compositionstart'));
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onSend).not.toHaveBeenCalled();

    // Immediately after compositionend (<120ms Safari window): Enter MUST NOT send
    textarea.dispatchEvent(new Event('compositionend'));
    fakeNow += 40;
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onSend).not.toHaveBeenCalled();

    // After protection window: normal Enter emits send once
    fakeNow += 200;
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onSend).toHaveBeenCalledTimes(1);

    // clearTextarea forcefully empties native DOM value
    textarea.value = 'stale residual text';
    expect(exposedComposer.value).toBeTruthy();
    exposedComposer.value?.clearTextarea();
    expect(textarea.value).toBe('');
  });

  it('Test 4: MessageList marks first row with is-first-row and renders localized status tooltips', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const messages: LocalMessage[] = [
      makeMessage({ id: 'm1', peerId: 2, status: 'sent', createdAt: 1000 }),
      makeMessage({ id: 'm2', peerId: 2, status: 'delivered', createdAt: 2000 }),
      makeMessage({ id: 'm3', peerId: 2, status: 'read', createdAt: 3000 })
    ];

    const app = createApp(() =>
      h(MessageList, {
        conversation: makeConversation({ peerId: 2 }),
        messages,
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
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    const rows = Array.from(mountEl.querySelectorAll('.msg-row'));
    expect(rows).toHaveLength(3);
    expect(rows[0].classList.contains('is-first-row')).toBe(true);
    expect(rows[1].classList.contains('is-first-row')).toBe(false);
    expect(rows[2].classList.contains('is-first-row')).toBe(false);

    const statusNodes = Array.from(mountEl.querySelectorAll('[data-testid="msg-status-indicator"]'));
    expect(statusNodes).toHaveLength(3);
    expect(statusNodes[0].getAttribute('title')).toBe(i18n.global.t('chat.statusSent'));
    expect(statusNodes[0].getAttribute('aria-label')).toBe(i18n.global.t('chat.statusSent'));
    expect(statusNodes[1].getAttribute('title')).toBe(i18n.global.t('chat.statusDelivered'));
    expect(statusNodes[1].getAttribute('aria-label')).toBe(i18n.global.t('chat.statusDelivered'));
    expect(statusNodes[2].getAttribute('title')).toBe(i18n.global.t('chat.statusRead'));
    expect(statusNodes[2].getAttribute('aria-label')).toBe(i18n.global.t('chat.statusRead'));
  });

  it('Test 5: ConversationSidebar aggregates non-muted unread badge and displays live typing preview', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const mockStore = createStore({
      state: () => ({
        contacts: [] as ContactItem[],
        incomingFriendRequests: [],
        conversations: [
          makeConversation({ peerId: 2, peerNickname: 'Alice', unreadCount: 3, muted: false }),
          makeConversation({ peerId: 3, peerNickname: 'Muted Bob', unreadCount: 5, muted: true }),
          makeConversation({ peerId: 4, peerNickname: 'Charlie', unreadCount: 2, muted: false })
        ],
        activePeerId: null as number | null
      }),
      getters: {
        currentUser: () => ({
          id: 1,
          username: 'me',
          nickname: 'Me',
          avatar_url: ''
        }),
        isPeerBlocked: () => () => false,
        peerPresence: () => (peerId: number): PeerPresence | undefined =>
          peerId === 2 ? { user_id: 2, online: true, last_seen: Date.now() } : undefined,
        isPeerTyping: () => (peerId: number) => peerId === 2
      }
    });

    const app = createApp(ConversationSidebar);
    app.use(mockStore);
    app.use(i18n);
    app.component('ElDropdown', PassthroughSlotStub);
    app.component('ElDropdownMenu', PassthroughSlotStub);
    app.component('ElDropdownItem', PassthroughSlotStub);
    app.component('ElButton', ElButtonStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    const chatsBadge = mountEl.querySelector('[data-testid="chats-unread-badge"]');
    expect(chatsBadge?.textContent?.trim()).toBe('5');

    const typingPreview = mountEl.querySelector('[data-testid="sidebar-typing-preview"]');
    expect(typingPreview).toBeTruthy();
    expect(typingPreview?.textContent?.trim()).toBe(i18n.global.t('chat.typing'));
  });

  it('Test 6: ForwardDialog filters contacts in real time via forward-search-input', async () => {
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const contacts: ContactItem[] = [
      {
        peer_id: 2,
        username: 'alice_chen',
        nickname: 'Alice',
        avatar_url: '',
        bio: '',
        status: CONTACT_STATUS_NORMAL,
        created_at: new Date().toISOString()
      },
      {
        peer_id: 3,
        username: 'bob_li',
        nickname: 'Bob',
        avatar_url: '',
        bio: '',
        status: CONTACT_STATUS_NORMAL,
        created_at: new Date().toISOString()
      },
      {
        peer_id: 4,
        username: 'charlie_wang',
        nickname: 'Charlie',
        avatar_url: '',
        bio: '',
        status: CONTACT_STATUS_NORMAL,
        created_at: new Date().toISOString()
      }
    ];

    const mockStore = createStore({
      state: () => ({ contacts }),
      getters: {
        currentUser: () => ({
          id: 1,
          username: 'owner',
          nickname: 'Owner',
          avatar_url: ''
        })
      }
    });

    const app = createApp(() => h(ForwardDialog, { modelValue: true }));
    app.use(mockStore);
    app.use(i18n);
    app.component('ElDialog', ElDialogStub);
    app.mount(mountEl);
    mountedApps.push({ unmount: () => app.unmount(), el: mountEl });
    await nextTick();

    expect(mountEl.querySelectorAll('.contact-row')).toHaveLength(4);

    const searchInput = mountEl.querySelector('[data-testid="forward-search-input"]') as HTMLInputElement;
    expect(searchInput).toBeTruthy();

    searchInput.value = 'BOB';
    searchInput.dispatchEvent(new Event('input'));
    await nextTick();

    const filteredRows = Array.from(mountEl.querySelectorAll('.contact-row'));
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0].textContent).toContain('Bob');
    expect(filteredRows[0].textContent).toContain('@bob_li');

    searchInput.value = 'nonexistent_target_xyz';
    searchInput.dispatchEvent(new Event('input'));
    await nextTick();

    expect(mountEl.querySelectorAll('.contact-row')).toHaveLength(0);
    expect(mountEl.querySelector('.empty-tip')).toBeTruthy();
  });

  it('Test 7: zh-CN and en-US contain non-empty status keys and maintain 100% full key parity', () => {
    const requiredChatKeys = ['statusSending', 'statusSent', 'statusDelivered', 'statusRead'] as const;
    for (const key of requiredChatKeys) {
      expect(typeof zhCN.chat[key]).toBe('string');
      expect(zhCN.chat[key].trim().length).toBeGreaterThan(0);
      expect(typeof enUS.chat[key]).toBe('string');
      expect(enUS.chat[key].trim().length).toBeGreaterThan(0);
    }

    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(enKeys).toEqual(zhKeys);
  });
});
