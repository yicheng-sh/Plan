import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import { ConversationDAO } from '@/db/conversationDao';
import { MessageDAO } from '@/db/messageDao';
import { SignalCryptoProvider, type KeyServerTransport } from '@/crypto/signalProvider';
import { PassthroughCryptoProvider } from '@/crypto/passthroughProvider';
import { shouldTriggerPrivacyNotification } from '@/utils/notification';
import type { PreKeyBundleResponse, UploadKeyBundlePayload } from '@/types/crypto';
import type { LocalMessage, MessagePlaintext } from '@/types/message';

class InMemoryKeyServer {
  private bundles = new Map<
    number,
    {
      registration_id: number;
      identity_pub_key: string;
      signed_prekey_id: number;
      signed_prekey_pub: string;
      signed_prekey_sig: string;
      otpks: Array<{ key_id: number; public_key: string }>;
    }
  >();

  transportFor(userId: number): KeyServerTransport {
    return {
      uploadKeyBundle: async (payload: UploadKeyBundlePayload) => {
        const prev = this.bundles.get(userId) ?? {
          registration_id: 0,
          identity_pub_key: '',
          signed_prekey_id: 0,
          signed_prekey_pub: '',
          signed_prekey_sig: '',
          otpks: []
        };
        if (payload.registration_id) prev.registration_id = payload.registration_id;
        if (payload.identity_pub_key) prev.identity_pub_key = payload.identity_pub_key;
        if (payload.signed_prekey_id) prev.signed_prekey_id = payload.signed_prekey_id;
        if (payload.signed_prekey_pub) prev.signed_prekey_pub = payload.signed_prekey_pub;
        if (payload.signed_prekey_sig) prev.signed_prekey_sig = payload.signed_prekey_sig;
        if (payload.one_time_prekeys?.length) prev.otpks.push(...payload.one_time_prekeys);
        this.bundles.set(userId, prev);
        return { remaining_count: prev.otpks.length };
      },
      fetchPeerKeyBundle: async (peerId: number): Promise<PreKeyBundleResponse> => {
        const b = this.bundles.get(peerId);
        if (!b) throw new Error('peer bundle missing');
        const otpk = b.otpks.shift();
        return {
          user_id: peerId,
          registration_id: b.registration_id,
          identity_pub_key: b.identity_pub_key,
          signed_prekey_id: b.signed_prekey_id,
          signed_prekey_pub: b.signed_prekey_pub,
          signed_prekey_sig: b.signed_prekey_sig,
          one_time_prekey: otpk
        };
      },
      fetchPreKeyCount: async () => ({
        remaining_count: this.bundles.get(userId)?.otpks.length ?? 0
      })
    };
  }
}

function makeMsg(overrides: Partial<LocalMessage> & { id: string; peerId: number }): LocalMessage {
  const createdAt = overrides.createdAt ?? 1_700_000_000_000;
  const contentType = overrides.contentType ?? 'text';
  return {
    id: overrides.id,
    serverMsgId: overrides.serverMsgId ?? `srv_${overrides.id}`,
    peerId: overrides.peerId,
    senderId: overrides.senderId ?? 1,
    direction: overrides.direction ?? 'out',
    contentType,
    plaintextPayload: overrides.plaintextPayload ?? {
      v: 1,
      type: contentType,
      text: `msg-${overrides.id}`,
      reply_to: null,
      burn_ttl: overrides.burnTtlSeconds ?? 0,
      view_once: Boolean(overrides.isViewOnce)
    },
    status: overrides.status ?? 'delivered',
    replyToId: overrides.replyToId ?? null,
    burnTtlSeconds: overrides.burnTtlSeconds ?? 0,
    burnAt: overrides.burnAt ?? null,
    isViewOnce: overrides.isViewOnce ?? false,
    viewOnceConsumed: overrides.viewOnceConsumed ?? false,
    editedAt: overrides.editedAt ?? null,
    reactions: overrides.reactions,
    createdAt
  };
}

describe('V1.2 Module 1 & 2 Regression: Signal & Passthrough decrypt preserve edit_target_id and reaction', () => {
  let aliceDb: ChatLocalDatabase;
  let bobDb: ChatLocalDatabase;

  beforeEach(() => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    aliceDb = new ChatLocalDatabase(`V12SigAlice_${suffix}`);
    bobDb = new ChatLocalDatabase(`V12SigBob_${suffix}`);
  });

  afterEach(async () => {
    aliceDb.close();
    bobDb.close();
    await aliceDb.delete();
    await bobDb.delete();
  });

  it('preserves edit_target_id and reaction fields across real Signal X3DH + Double Ratchet round-trip', async () => {
    const server = new InMemoryKeyServer();
    const alice = new SignalCryptoProvider({ userId: 101, db: aliceDb, transport: server.transportFor(101) });
    const bob = new SignalCryptoProvider({ userId: 202, db: bobDb, transport: server.transportFor(202) });

    await alice.ensureInitialized();
    await bob.ensureInitialized();

    const editPayload: MessagePlaintext = {
      v: 1,
      type: 'edit',
      text: 'Updated E2EE text',
      reply_to: null,
      burn_ttl: 0,
      view_once: false,
      edit_target_id: 'orig-client-msg-42'
    };
    const encEdit = await alice.encrypt(202, editPayload);
    const decEdit = await bob.decrypt(101, encEdit.envelopeType, encEdit.ciphertext);
    expect(decEdit.type).toBe('edit');
    expect(decEdit.edit_target_id).toBe('orig-client-msg-42');
    expect(decEdit.text).toBe('Updated E2EE text');

    const reactPayload: MessagePlaintext = {
      v: 1,
      type: 'reaction',
      text: '',
      reply_to: null,
      burn_ttl: 0,
      view_once: false,
      reaction: {
        target_msg_id: 'orig-client-msg-42',
        emoji: '🔥',
        action: 'add'
      }
    };
    const encReact = await bob.encrypt(101, reactPayload);
    const decReact = await alice.decrypt(202, encReact.envelopeType, encReact.ciphertext);
    expect(decReact.type).toBe('reaction');
    expect(decReact.reaction).toEqual({
      target_msg_id: 'orig-client-msg-42',
      emoji: '🔥',
      action: 'add'
    });
  });

  it('preserves edit_target_id and reaction across PassthroughCryptoProvider round-trip', async () => {
    const provider = new PassthroughCryptoProvider();
    const enc = await provider.encrypt(2, {
      v: 1,
      type: 'reaction',
      text: '',
      reply_to: null,
      burn_ttl: 0,
      view_once: false,
      edit_target_id: 't1',
      reaction: { target_msg_id: 't1', emoji: '👍', action: 'remove' }
    });
    const dec = await provider.decrypt(1, enc.envelopeType, enc.ciphertext);
    expect(dec.edit_target_id).toBe('t1');
    expect(dec.reaction).toEqual({ target_msg_id: 't1', emoji: '👍', action: 'remove' });
  });
});

describe('V1.2 Modules 1-5: Drafts, Reactions, Pagination, Shared Media & Batch Delete', () => {
  let db: ChatLocalDatabase;
  let convDao: ConversationDAO;
  let msgDao: MessageDAO;

  beforeEach(() => {
    db = new ChatLocalDatabase(`V12Dao_${Date.now()}_${Math.random().toString(16).slice(2)}`);
    convDao = new ConversationDAO(db);
    msgDao = new MessageDAO(db);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('persists and clears per-conversation draftText in ConversationDAO', async () => {
    await convDao.upsertFromContact({
      peer_id: 7,
      username: 'bob',
      nickname: 'Bob',
      avatar_url: '',
      bio: '',
      status: 1,
      created_at: new Date().toISOString()
    });

    await convDao.setDraftText(7, 'Half-typed secret draft');
    expect((await convDao.getByPeerId(7))?.draftText).toBe('Half-typed secret draft');

    await convDao.setDraftText(7, '   ');
    expect((await convDao.getByPeerId(7))?.draftText).toBe('');
  });

  it('applies, deduplicates, removes reactions, rejects revoked/system rows, and preserves burn timers', async () => {
    const t0 = 1_700_000_000_000;
    const burnAt = t0 + 30_000;
    await msgDao.put(makeMsg({ id: 'r1', peerId: 2, burnTtlSeconds: 30, burnAt, createdAt: t0 }));

    // Add + deduplicate user 1
    await msgDao.applyMessageReaction('r1', '👍', 1, 'add');
    await msgDao.applyMessageReaction('r1', '👍', 1, 'add');
    const afterPeer = await msgDao.applyMessageReaction('r1', '👍', 2, 'add');
    expect(afterPeer?.reactions).toEqual({ '👍': [1, 2] });
    expect(afterPeer?.burnTtlSeconds).toBe(30);
    expect(afterPeer?.burnAt).toBe(burnAt);

    // Remove user 1, then user 2 -> key cleaned up
    const afterRm1 = await msgDao.applyMessageReaction('r1', '👍', 1, 'remove');
    expect(afterRm1?.reactions).toEqual({ '👍': [2] });
    const afterRm2 = await msgDao.applyMessageReaction('r1', '👍', 2, 'remove');
    expect(afterRm2?.reactions).toBeUndefined();

    // Revoked message rejects reactions
    await msgDao.markRevoked('r1');
    expect(await msgDao.applyMessageReaction('r1', '❤️', 1, 'add')).toBeUndefined();

    // Reaction control frames never trigger privacy notifications
    expect(
      shouldTriggerPrivacyNotification({
        settings: { desktopEnabled: true, soundEnabled: true },
        isDocumentHidden: true,
        isWindowFocused: false,
        isConversationMuted: false,
        contentType: 'reaction'
      })
    ).toEqual({ notifyDesktop: false, playSound: false });
  });

  it('paginates message history backwards and loads cross-page jump targets via listByPeerIncludingMessage', async () => {
    const base = 1_700_000_000_000;
    for (let i = 1; i <= 120; i += 1) {
      await msgDao.put(makeMsg({ id: `m_${String(i).padStart(3, '0')}`, peerId: 9, createdAt: base + i * 1000 }));
    }

    const latest = await msgDao.listByPeerLatest(9, 50);
    expect(latest.messages).toHaveLength(50);
    expect(latest.hasMore).toBe(true);
    expect(latest.messages[0].id).toBe('m_071');
    expect(latest.messages[49].id).toBe('m_120');

    const loadedIds = new Set(latest.messages.map((m) => m.id));
    const page2 = await msgDao.listByPeerBefore(9, latest.messages[0].createdAt, 50, loadedIds);
    expect(page2.messages).toHaveLength(50);
    expect(page2.hasMore).toBe(true);
    expect(page2.messages[0].id).toBe('m_021');
    expect(page2.messages[49].id).toBe('m_070');

    for (const m of page2.messages) loadedIds.add(m.id);
    const page3 = await msgDao.listByPeerBefore(9, page2.messages[0].createdAt, 50, loadedIds);
    expect(page3.messages).toHaveLength(20);
    expect(page3.hasMore).toBe(false);
    expect(page3.messages[0].id).toBe('m_001');

    // Cross-page jump to message #5 includes m_005 through m_120
    const jumped = await msgDao.listByPeerIncludingMessage(9, 'm_005', 50);
    expect(jumped.found).toBe(true);
    expect(jumped.messages.some((m) => m.id === 'm_005')).toBe(true);
    expect(jumped.messages[jumped.messages.length - 1].id).toBe('m_120');

    // Batch local delete removes only chosen IDs
    await msgDao.deleteLocalBatch(['m_001', 'm_002']);
    expect(await msgDao.getById('m_001')).toBeUndefined();
    expect(await msgDao.getById('m_003')).toBeDefined();
  });

  it('filters Shared Media by category and excludes revoked, burned, and consumed view-once items', async () => {
    const now = 1_700_000_500_000;
    const mediaMeta = (name: string, mime: string, durationSec?: number) => ({
      object_key: `${name}.enc`,
      file_key_b64: 'k',
      iv_b64: 'i',
      sha256: 's',
      mime,
      name,
      size: 1024,
      duration_sec: durationSec
    });

    await msgDao.put(
      makeMsg({
        id: 'img-ok',
        peerId: 5,
        contentType: 'image',
        createdAt: now - 3000,
        plaintextPayload: { v: 1, type: 'image', text: '', reply_to: null, burn_ttl: 0, view_once: false, media: mediaMeta('ok.png', 'image/png') }
      })
    );
    await msgDao.put(
      makeMsg({
        id: 'img-vo-unconsumed',
        peerId: 5,
        contentType: 'image',
        isViewOnce: true,
        viewOnceConsumed: false,
        createdAt: now - 2000,
        plaintextPayload: { v: 1, type: 'image', text: '', reply_to: null, burn_ttl: 0, view_once: true, media: mediaMeta('vo.png', 'image/png') }
      })
    );
    await msgDao.put(
      makeMsg({
        id: 'img-vo-consumed',
        peerId: 5,
        contentType: 'image',
        isViewOnce: true,
        viewOnceConsumed: true,
        createdAt: now - 1000,
        plaintextPayload: { v: 1, type: 'image', text: '', reply_to: null, burn_ttl: 0, view_once: true, media: mediaMeta('vo2.png', 'image/png') }
      })
    );
    await msgDao.put(
      makeMsg({
        id: 'img-burned',
        peerId: 5,
        contentType: 'image',
        burnTtlSeconds: 5,
        burnAt: now - 10,
        createdAt: now - 500,
        plaintextPayload: { v: 1, type: 'image', text: '', reply_to: null, burn_ttl: 5, view_once: false, media: mediaMeta('burned.png', 'image/png') }
      })
    );
    await msgDao.put(
      makeMsg({
        id: 'file-ok',
        peerId: 5,
        contentType: 'file',
        createdAt: now - 400,
        plaintextPayload: { v: 1, type: 'file', text: '', reply_to: null, burn_ttl: 0, view_once: false, media: mediaMeta('spec.pdf', 'application/pdf') }
      })
    );
    await msgDao.put(
      makeMsg({
        id: 'file-revoked',
        peerId: 5,
        contentType: 'file',
        status: 'revoked',
        createdAt: now - 300,
        plaintextPayload: { v: 1, type: 'file', text: '', reply_to: null, burn_ttl: 0, view_once: false, media: mediaMeta('rev.pdf', 'application/pdf') }
      })
    );
    await msgDao.put(
      makeMsg({
        id: 'audio-ok',
        peerId: 5,
        contentType: 'audio',
        createdAt: now - 200,
        plaintextPayload: { v: 1, type: 'audio', text: '', reply_to: null, burn_ttl: 0, view_once: false, media: mediaMeta('v.webm', 'audio/webm', 8) }
      })
    );

    const images = await msgDao.listMediaByPeer(5, 'image', { nowMs: now });
    expect(images.map((m) => m.id)).toEqual(['img-vo-unconsumed', 'img-ok']);

    const files = await msgDao.listMediaByPeer(5, 'file', { nowMs: now });
    expect(files.map((m) => m.id)).toEqual(['file-ok']);

    const audios = await msgDao.listMediaByPeer(5, 'audio', { nowMs: now });
    expect(audios.map((m) => m.id)).toEqual(['audio-ok']);
  });
});
