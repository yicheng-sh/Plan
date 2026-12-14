import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyThemeToDocument, useTheme } from '@/composables/useTheme';
import { i18n, setAppLocale } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import { getChatLocalDB, deleteChatLocalDB } from '@/db/index';
import {
  clearLocalMessagesAndMediaCache,
  inspectLocalStorageUsage
} from '@/utils/storageManager';

describe('Module 7: Theme, i18n parity & Local Storage Manager', () => {
  beforeEach(async () => {
    localStorage.clear();
    await deleteChatLocalDB(777);
  });

  it('switches light/dark/system themes and updates document root attributes', () => {
    const { setThemeMode, themeMode } = useTheme();
    setThemeMode('dark');
    expect(themeMode.value).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('chat_theme_mode')).toBe('dark');

    setThemeMode('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    applyThemeToDocument('system');
    expect(['light', 'dark']).toContain(document.documentElement.getAttribute('data-theme'));
  });

  it('keeps zh-CN and en-US i18n top-level sections and keys in sync and switches cleanly', () => {
    expect(Object.keys(zhCN).sort()).toEqual(Object.keys(enUS).sort());
    for (const section of Object.keys(zhCN) as Array<keyof typeof zhCN>) {
      expect(Object.keys(zhCN[section]).sort()).toEqual(Object.keys(enUS[section]).sort());
    }

    setAppLocale('en-US');
    expect(i18n.global.locale.value).toBe('en-US');
    expect(localStorage.getItem('chat_locale')).toBe('en-US');

    setAppLocale('zh-CN');
    expect(i18n.global.locale.value).toBe('zh-CN');
  });

  it('estimates local IndexedDB usage and clears messages/conversations while keeping identity keys', async () => {
    const db = getChatLocalDB(777);
    await db.identity.put({ key: 'identityKeyPair', value: 'mock-private-key' });
    await db.conversations.put({
      peerId: 2,
      peerUsername: 'bob',
      peerNickname: 'Bob',
      peerAvatar: '',
      lastMsgPreview: 'hello',
      lastMsgAt: Date.now(),
      unreadCount: 0,
      pinned: false,
      muted: false,
      burnTtlSeconds: 0
    });
    await db.messages.put({
      id: 'm-storage-1',
      serverMsgId: 's-1',
      peerId: 2,
      senderId: 777,
      direction: 'out',
      contentType: 'text',
      plaintextPayload: {
        v: 1,
        type: 'text',
        text: 'hello local storage',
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
      createdAt: Date.now()
    });

    const before = await inspectLocalStorageUsage(777);
    expect(before.messageCount).toBe(1);
    expect(before.conversationCount).toBe(1);
    expect(before.estimatedBytes).toBeGreaterThan(0);

    await clearLocalMessagesAndMediaCache(777);

    const after = await inspectLocalStorageUsage(777);
    expect(after.messageCount).toBe(0);
    expect(after.conversationCount).toBe(0);
    // Identity private keys must stay preserved
    expect(await db.identity.get('identityKeyPair')).toBeDefined();
  });
});
