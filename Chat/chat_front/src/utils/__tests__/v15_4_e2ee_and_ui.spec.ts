import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type FunctionalComponent } from 'vue';
import { createStore } from 'vuex';
import { ElMessage, ElMessageBox } from 'element-plus';
import { KeyHelper } from '@privacyresearch/libsignal-protocol-typescript';
import { ChatLocalDatabase } from '@/db/index';
import { SignalCryptoProvider, type KeyServerTransport } from '@/crypto/signalProvider';
import { arrayBufferToBase64 } from '@/crypto/encoding';
import * as cryptoIndex from '@/crypto/index';
import { i18n } from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';
import enUS from '@/i18n/en-US';
import SessionDetailsDrawer from '@/components/SessionDetailsDrawer.vue';
import type { LocalConversation } from '@/types/contact';
import type { PreKeyBundleResponse, UploadKeyBundlePayload } from '@/types/crypto';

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

const ElDrawerStub: FunctionalComponent = (_props, { attrs, slots }) =>
  (attrs.modelValue ?? attrs['model-value'])
    ? h('div', { 'data-testid': 'stub-drawer' }, slots.default ? slots.default() : [])
    : null;

const ElAlertStub: FunctionalComponent = (_props, { attrs }) =>
  h('div', { 'data-testid': 'stub-alert' }, String(attrs.title ?? ''));

const ElButtonStub: FunctionalComponent = (_props, { slots, attrs }) =>
  h(
    'button',
    { type: 'button', disabled: Boolean(attrs.disabled), onClick: attrs.onClick },
    slots.default ? slots.default() : []
  );

async function makeFakePeerBundle(userId: number): Promise<PreKeyBundleResponse> {
  const regId = KeyHelper.generateRegistrationId();
  const idPair = await KeyHelper.generateIdentityKeyPair();
  const spk = await KeyHelper.generateSignedPreKey(idPair, 1);
  return {
    user_id: userId,
    registration_id: regId,
    identity_pub_key: arrayBufferToBase64(idPair.pubKey),
    signed_prekey_id: 1,
    signed_prekey_pub: arrayBufferToBase64(spk.keyPair.pubKey),
    signed_prekey_sig: arrayBufferToBase64(spk.signature)
  };
}

describe('V1.5.4 E2EE decrypt root-cause fix & UI regression suite', () => {
  const createdDbs: ChatLocalDatabase[] = [];

  function openTempDb(suffix: string): ChatLocalDatabase {
    const db = new ChatLocalDatabase(`CipherChatV154Test_${suffix}_${Date.now()}_${Math.random()}`);
    createdDbs.push(db);
    return db;
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    while (createdDbs.length > 0) {
      const db = createdDbs.pop();
      if (db) {
        db.close();
        await db.delete();
      }
    }
  });

  it('Test 1: getSafetyNumber fetches peer bundle with { readonly: true } and creates no signal_sessions', async () => {
    const db = openTempDb('t1');
    const selfId = 501;
    const peerId = 502;
    const peerBundle = await makeFakePeerBundle(peerId);

    const fetchPeerKeyBundle = vi.fn(
      async (userId: number, options?: { readonly?: boolean }): Promise<PreKeyBundleResponse> => {
        void options;
        if (userId === peerId) {
          return peerBundle;
        }
        throw new Error('404 not found');
      }
    );
    const transport: KeyServerTransport = {
      uploadKeyBundle: vi.fn(async (payload: UploadKeyBundlePayload) => ({
        remaining_count: payload.one_time_prekeys?.length ?? 50
      })),
      fetchPeerKeyBundle,
      fetchPreKeyCount: vi.fn(async () => ({ remaining_count: 50 }))
    };

    const provider = new SignalCryptoProvider({ userId: selfId, db, transport });
    await provider.ensureInitialized();
    fetchPeerKeyBundle.mockClear();

    const safety = await provider.getSafetyNumber(peerId);
    expect(safety.digits).toHaveLength(60);
    expect(fetchPeerKeyBundle).toHaveBeenCalledTimes(1);
    expect(fetchPeerKeyBundle).toHaveBeenCalledWith(peerId, { readonly: true });

    // No X3DH session should be created merely by viewing Safety Number
    expect(await db.signal_sessions.count()).toBe(0);
    // Peer identity key should be cached locally for subsequent views
    expect(await db.identity.get(`peerIdentity:${peerId}`)).toBeDefined();
  });

  it('Test 2: doInitialize triggers one-time v1.5.4 OTPK resync when bundleSyncVersion is missing and skips on reload', async () => {
    const db = openTempDb('t2');
    const selfId = 601;

    let uploadedSelfBundle: PreKeyBundleResponse | null = null;
    const uploadSpy = vi.fn(async (payload: UploadKeyBundlePayload) => {
      if (payload.identity_pub_key && payload.registration_id && payload.signed_prekey_id) {
        uploadedSelfBundle = {
          user_id: selfId,
          registration_id: payload.registration_id,
          identity_pub_key: payload.identity_pub_key,
          signed_prekey_id: payload.signed_prekey_id,
          signed_prekey_pub: payload.signed_prekey_pub ?? '',
          signed_prekey_sig: payload.signed_prekey_sig ?? ''
        };
      }
      return { remaining_count: payload.one_time_prekeys?.length ?? 50 };
    });
    const fetchSpy = vi.fn(async (userId: number): Promise<PreKeyBundleResponse> => {
      if (userId === selfId && uploadedSelfBundle) {
        return uploadedSelfBundle;
      }
      throw new Error('404 not found');
    });

    const transport: KeyServerTransport = {
      uploadKeyBundle: uploadSpy,
      fetchPeerKeyBundle: fetchSpy,
      fetchPreKeyCount: vi.fn(async () => ({ remaining_count: 50 }))
    };

    // Initial boot creates local identity & uploads initial bundle
    const initialProvider = new SignalCryptoProvider({ userId: selfId, db, transport });
    await initialProvider.ensureInitialized();
    expect(await initialProvider.getSignalStore().getBundleSyncVersion()).toBe('v1.5.4');

    // Simulate legacy pre-v1.5.4 client: existing identity in IndexedDB, server matches device_keys,
    // but bundleSyncVersion is absent (null).
    await db.identity.delete('bundleSyncVersion');
    uploadSpy.mockClear();
    fetchSpy.mockClear();

    const upgradedProvider = new SignalCryptoProvider({ userId: selfId, db, transport });
    await upgradedProvider.ensureInitialized();

    expect(fetchSpy).toHaveBeenCalledWith(selfId, { readonly: true });
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0][0].identity_pub_key).toBeTruthy();
    expect(await upgradedProvider.getSignalStore().getBundleSyncVersion()).toBe('v1.5.4');

    // Second reload with 'v1.5.4' already stored MUST NOT re-upload full bundle
    uploadSpy.mockClear();
    const reloadedProvider = new SignalCryptoProvider({ userId: selfId, db, transport });
    await reloadedProvider.ensureInitialized();
    expect(uploadSpy).not.toHaveBeenCalled();
  });

  it('Test 3: resetPeerSession clears only target peer signal_sessions while preserving peerIdentity and other peers', async () => {
    const db = openTempDb('t3');
    const selfId = 701;
    const targetPeerId = 702;
    const otherPeerId = 703;

    const transport: KeyServerTransport = {
      uploadKeyBundle: vi.fn(async () => ({ remaining_count: 50 })),
      fetchPeerKeyBundle: vi.fn(async (userId: number) => makeFakePeerBundle(userId)),
      fetchPreKeyCount: vi.fn(async () => ({ remaining_count: 50 }))
    };

    const provider = new SignalCryptoProvider({ userId: selfId, db, transport });
    await provider.ensureInitialized();

    // Seed sessions for targetPeerId (multiple devices) and otherPeerId, plus peerIdentity caches
    await db.signal_sessions.bulkPut([
      { address: `${targetPeerId}.1`, record: '{"session":"target-d1"}' },
      { address: `${targetPeerId}.2`, record: '{"session":"target-d2"}' },
      { address: `${otherPeerId}.1`, record: '{"session":"other-d1"}' }
    ]);
    await db.identity.bulkPut([
      { key: `peerIdentity:${targetPeerId}`, value: 'dGFyZ2V0LWlk' },
      { key: `peerIdentity:${otherPeerId}`, value: 'b3RoZXItaWQ=' }
    ]);

    await provider.resetPeerSession(targetPeerId);

    // Target peer sessions are gone
    expect(await db.signal_sessions.get(`${targetPeerId}.1`)).toBeUndefined();
    expect(await db.signal_sessions.get(`${targetPeerId}.2`)).toBeUndefined();
    // Target peerIdentity and other peer's session remain completely intact
    expect(await db.identity.get(`peerIdentity:${targetPeerId}`)).toEqual({
      key: `peerIdentity:${targetPeerId}`,
      value: 'dGFyZ2V0LWlk'
    });
    expect(await db.signal_sessions.get(`${otherPeerId}.1`)).toEqual({
      address: `${otherPeerId}.1`,
      record: '{"session":"other-d1"}'
    });
  });

  it('Test 4: SessionDetailsDrawer renders reset-crypto-session-btn and dispatches resetPeerCryptoSession on confirm', async () => {
    const peerId = 808;
    const conv: LocalConversation = {
      peerId,
      peerUsername: 'bob_reset',
      peerNickname: 'Bob Reset',
      peerAvatar: '',
      pinned: false,
      muted: false,
      unreadCount: 0,
      lastMsgPreview: '',
      lastMsgAt: Date.now(),
      burnTtlSeconds: 0
    };

    vi.spyOn(cryptoIndex, 'getActiveSignalProvider').mockReturnValue({
      getSafetyNumber: vi.fn(async () => ({
        digits: '1'.repeat(60),
        groups: Array.from({ length: 12 }, () => '11111'),
        qrDataUrl: 'data:image/png;base64,iVBORw0KGgo='
      }))
    } as never);
    const confirmSpy = vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never);
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() }) as never);
    const resetActionSpy = vi.fn(async (...args: [unknown, number]) => {
      void args;
    });

    const mockStore = createStore({
      state: () => ({}),
      actions: {
        resetPeerCryptoSession: resetActionSpy,
        setSafetyVerified: vi.fn(),
        listSharedMedia: vi.fn(async () => [])
      }
    });

    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const DrawerHost: FunctionalComponent = () =>
      h(SessionDetailsDrawer, {
        modelValue: true,
        conversation: conv,
        isSavedMessages: false
      });
    const app = createApp(DrawerHost);
    app.use(i18n);
    app.use(mockStore);
    app.component('ElDrawer', ElDrawerStub);
    app.component('ElAlert', ElAlertStub);
    app.component('ElButton', ElButtonStub);
    app.mount(mountEl);
    await nextTick();

    const resetBtn = mountEl.querySelector('[data-testid="reset-crypto-session-btn"]') as HTMLButtonElement | null;
    expect(resetBtn).not.toBeNull();

    resetBtn?.click();
    await vi.waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(resetActionSpy).toHaveBeenCalledTimes(1);
      expect(resetActionSpy.mock.calls[0][1]).toBe(peerId);
      expect(successSpy).toHaveBeenCalledTimes(1);
    });

    app.unmount();
  });

  it('Test 5: zh-CN.ts and en-US.ts contain all safety.resetSession* keys and maintain 100% key parity', () => {
    const requiredKeys = [
      'safety.resetSessionBtn',
      'safety.resetSessionConfirmTitle',
      'safety.resetSessionConfirmDesc',
      'safety.resetSessionConfirmBtn',
      'safety.resetSessionSuccess',
      'safety.resetSessionFailed'
    ];
    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);

    for (const k of requiredKeys) {
      expect(zhKeys).toContain(k);
      expect(enKeys).toContain(k);
    }
    expect(zhKeys).toEqual(enKeys);
  });
});
