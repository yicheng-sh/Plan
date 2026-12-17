import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatLocalDatabase } from '@/db/index';
import { MessageDAO } from '@/db/messageDao';
import {
  BURN_DURATION_OPTIONS,
  computeLocalBurnAt,
  DEFAULT_QUICK_BURN_SECONDS,
  formatBurnCompact,
  formatBurnDuration,
  formatBurnRemaining,
  sweepExpiredMessages
} from '@/composables/useBurnTimer';
import {
  hashAppPasscode,
  loadPrivacySettings,
  savePrivacySettings,
  shouldTriggerAutoLock,
  validatePasscodeFormat,
  verifyAppPasscode
} from '@/utils/privacyLock';
import type { LocalMessage } from '@/types/message';

function makeBurnMessage(params: {
  id: string;
  peerId: number;
  direction: 'in' | 'out';
  burnTtlSeconds: number;
  createdAt: number;
}): LocalMessage {
  return {
    id: params.id,
    serverMsgId: `srv_${params.id}`,
    peerId: params.peerId,
    senderId: params.direction === 'out' ? 1 : params.peerId,
    direction: params.direction,
    contentType: 'text',
    plaintextPayload: {
      v: 1,
      type: 'text',
      text: '绝密阅后即焚消息',
      reply_to: null,
      burn_ttl: params.burnTtlSeconds,
      view_once: false
    },
    status: params.direction === 'out' ? 'delivered' : 'delivered',
    replyToId: null,
    burnTtlSeconds: params.burnTtlSeconds,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    createdAt: params.createdAt
  };
}

describe('Module 5: Burn-After-Reading read-triggered countdown & physical deletion', () => {
  let senderDb: ChatLocalDatabase;
  let receiverDb: ChatLocalDatabase;

  beforeEach(() => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    senderDb = new ChatLocalDatabase(`BurnSender_${suffix}`);
    receiverDb = new ChatLocalDatabase(`BurnReceiver_${suffix}`);
  });

  afterEach(async () => {
    senderDb.close();
    receiverDb.close();
    await senderDb.delete();
    await receiverDb.delete();
  });

  it('does NOT destroy 5s burn messages before read; physically deletes on both sides 5s after read', async () => {
    const senderDao = new MessageDAO(senderDb);
    const receiverDao = new MessageDAO(receiverDb);

    const t0 = 1_700_000_000_000;
    await senderDao.put(
      makeBurnMessage({ id: 'burn-1', peerId: 2, direction: 'out', burnTtlSeconds: 5, createdAt: t0 })
    );
    await receiverDao.put(
      makeBurnMessage({ id: 'burn-1', peerId: 1, direction: 'in', burnTtlSeconds: 5, createdAt: t0 })
    );
    // Also store a normal non-burning message to ensure sweep never deletes non-burning messages
    await senderDao.put(
      makeBurnMessage({ id: 'keep-1', peerId: 2, direction: 'out', burnTtlSeconds: 0, createdAt: t0 + 1 })
    );

    // 1. Before read (even 10 seconds later): burnAt is null -> MUST NOT be destroyed!
    expect(await sweepExpiredMessages(senderDb, t0 + 10_000)).toHaveLength(0);
    expect(await sweepExpiredMessages(receiverDb, t0 + 10_000)).toHaveLength(0);
    expect(await senderDao.getById('burn-1')).toBeDefined();
    expect(await receiverDao.getById('burn-1')).toBeDefined();

    // 2. Receiver opens conversation & reads at tRead = t0 + 10_000 -> arms both sides
    const tRead = t0 + 10_000;
    const armedReceiver = await receiverDao.armIncomingBurnTimers(1, tRead);
    const armedSender = await senderDao.markOutgoingReadUpTo(2, 'burn-1', tRead);
    expect(armedReceiver).toEqual(['burn-1']);
    expect(armedSender).toEqual(['burn-1']);

    const senderMsg = await senderDao.getById('burn-1');
    const receiverMsg = await receiverDao.getById('burn-1');
    expect(senderMsg?.burnAt).toBe(tRead + 5_000);
    expect(receiverMsg?.burnAt).toBe(tRead + 5_000);
    expect(senderMsg?.status).toBe('read');

    // 3. At tRead + 4999ms (1ms before deadline): still intact on both sides
    expect(await sweepExpiredMessages(senderDb, tRead + 4_999)).toHaveLength(0);
    expect(await sweepExpiredMessages(receiverDb, tRead + 4_999)).toHaveLength(0);

    // 4. At tRead + 5000ms (deadline reached): physically deleted on both sides
    const evictedSender: string[] = [];
    const evictedReceiver: string[] = [];
    const expiredS = await sweepExpiredMessages(senderDb, tRead + 5_000, (rows) => {
      evictedSender.push(...rows.map((r) => r.id));
    });
    const expiredR = await sweepExpiredMessages(receiverDb, tRead + 5_000, (rows) => {
      evictedReceiver.push(...rows.map((r) => r.id));
    });

    expect(expiredS.map((m) => m.id)).toEqual(['burn-1']);
    expect(expiredR.map((m) => m.id)).toEqual(['burn-1']);
    expect(evictedSender).toEqual(['burn-1']);
    expect(evictedReceiver).toEqual(['burn-1']);

    // 5. Verify IndexedDB physical deletion (unrecoverable after reload) while non-burn message remains
    expect(await senderDao.getById('burn-1')).toBeUndefined();
    expect(await receiverDao.getById('burn-1')).toBeUndefined();
    expect(await senderDao.getById('keep-1')).toBeDefined();
  });

  it('formats all V1.0.1 burn tiers (3s/5s/10s/30s/1m/1h/24h) and defaults quick-burn to 3s', () => {
    expect(DEFAULT_QUICK_BURN_SECONDS).toBe(3);
    expect(BURN_DURATION_OPTIONS.map((o) => o.seconds)).toEqual([0, 3, 5, 10, 30, 60, 3600, 86400]);

    expect(formatBurnDuration(0)).toBe('关闭');
    expect(formatBurnDuration(3)).toBe('3 秒');
    expect(formatBurnDuration(5)).toBe('5 秒');
    expect(formatBurnDuration(10)).toBe('10 秒');
    expect(formatBurnDuration(30)).toBe('30 秒');
    expect(formatBurnDuration(60)).toBe('1 分钟');
    expect(formatBurnDuration(3600)).toBe('1 小时');
    expect(formatBurnDuration(86400)).toBe('24 小时');

    expect(formatBurnCompact(0)).toBe('');
    expect(formatBurnCompact(3)).toBe('3s');
    expect(formatBurnCompact(5)).toBe('5s');
    expect(formatBurnCompact(10)).toBe('10s');
    expect(formatBurnCompact(30)).toBe('30s');
    expect(formatBurnCompact(60)).toBe('1m');
    expect(formatBurnCompact(3600)).toBe('1h');
    expect(formatBurnCompact(86400)).toBe('24h');

    expect(formatBurnRemaining(null, 3, 1000)).toBe('3 秒');
    expect(formatBurnRemaining(6000, 5, 2500)).toBe('4s');
    expect(formatBurnRemaining(125_000, 120, 0)).toBe('2m5s');
  });

  it('computes burnAt strictly from local clock, immune to remote clock skew (±1h), and supports burnOnly sync', async () => {
    const senderDao = new MessageDAO(senderDb);
    const receiverDao = new MessageDAO(receiverDb);

    const localNow = 1_700_000_000_000;
    const remoteSkewedPast = localNow - 3_600_000; // remote device clock 1 hour behind
    const remoteSkewedFuture = localNow + 3_600_000; // remote device clock 1 hour ahead

    expect(computeLocalBurnAt(0, localNow)).toBeNull();
    expect(computeLocalBurnAt(3, localNow)).toBe(localNow + 3_000);

    // Receiver gets a message whose remote createdAt is 1h in the past; arming MUST use localNow
    await receiverDao.put(
      makeBurnMessage({
        id: 'skew-in-1',
        peerId: 1,
        direction: 'in',
        burnTtlSeconds: 3,
        createdAt: remoteSkewedPast
      })
    );
    await receiverDao.armIncomingBurnTimers(1, localNow);
    const armedIn = await receiverDao.getById('skew-in-1');
    expect(armedIn?.burnAt).toBe(localNow + 3_000);
    // Must NOT expire immediately despite remote timestamp being 1 hour old
    expect(await sweepExpiredMessages(receiverDb, localNow + 2_500)).toHaveLength(0);
    expect(await sweepExpiredMessages(receiverDb, localNow + 3_000)).toHaveLength(1);

    // Sender receives force_burn_sync while hide_read_receipt=true (burnOnly=true) and remote clock is skewed
    await senderDao.put(
      makeBurnMessage({
        id: 'skew-out-normal',
        peerId: 2,
        direction: 'out',
        burnTtlSeconds: 0,
        createdAt: remoteSkewedFuture - 10
      })
    );
    await senderDao.put(
      makeBurnMessage({
        id: 'skew-out-burn',
        peerId: 2,
        direction: 'out',
        burnTtlSeconds: 3,
        createdAt: remoteSkewedFuture
      })
    );
    await senderDao.markOutgoingReadUpTo(2, 'skew-out-burn', localNow, { burnOnly: true });

    const outBurn = await senderDao.getById('skew-out-burn');
    const outNormal = await senderDao.getById('skew-out-normal');
    expect(outBurn?.burnAt).toBe(localNow + 3_000);
    expect(outBurn?.status).toBe('read');
    // Non-burn message remains 'delivered' when burnOnly=true
    expect(outNormal?.status).toBe('delivered');
    expect(outNormal?.burnAt).toBeNull();
  });

  it('NEVER deletes normal non-burn messages even if burnAt is null, 0, or corrupted past timestamp', async () => {
    const dao = new MessageDAO(senderDb);
    const now = 1_700_000_000_000;

    await dao.put(
      makeBurnMessage({ id: 'normal-null', peerId: 2, direction: 'out', burnTtlSeconds: 0, createdAt: now })
    );
    await dao.put({
      ...makeBurnMessage({ id: 'normal-zero', peerId: 2, direction: 'out', burnTtlSeconds: 0, createdAt: now + 1 }),
      burnAt: 0
    });
    await dao.put({
      ...makeBurnMessage({ id: 'normal-corrupted', peerId: 2, direction: 'out', burnTtlSeconds: 0, createdAt: now + 2 }),
      burnAt: now - 5_000
    });

    const deleted = await sweepExpiredMessages(senderDb, now + 60_000);
    expect(deleted).toHaveLength(0);
    expect(await dao.getById('normal-null')).toBeDefined();
    expect(await dao.getById('normal-zero')).toBeDefined();
    expect(await dao.getById('normal-corrupted')).toBeDefined();
  });
});

describe('Module 5: App Passcode Lock & Background Blur privacy guard', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('validates passcode length, stores only salted PBKDF2 hash, and verifies unlock', async () => {
    expect(validatePasscodeFormat('123')).toBe(false);
    expect(validatePasscodeFormat('1234')).toBe(true);
    expect(validatePasscodeFormat('12345678')).toBe(true);
    expect(validatePasscodeFormat('123456789')).toBe(false);

    const { saltB64, hashB64 } = await hashAppPasscode('246810');
    expect(saltB64.length).toBeGreaterThan(10);
    expect(hashB64.length).toBeGreaterThan(20);
    expect(hashB64).not.toContain('246810');

    savePrivacySettings({
      lockEnabled: true,
      saltB64,
      hashB64,
      autoLockSeconds: 60,
      blurOnBackground: true
    });

    const rawStored = localStorage.getItem('chat_privacy_guard_v1') ?? '';
    expect(rawStored).not.toContain('246810');

    const loaded = loadPrivacySettings();
    expect(loaded.lockEnabled).toBe(true);
    expect(loaded.autoLockSeconds).toBe(60);
    expect(loaded.blurOnBackground).toBe(true);

    expect(await verifyAppPasscode('246810', loaded.saltB64, loaded.hashB64)).toBe(true);
    expect(await verifyAppPasscode('999999', loaded.saltB64, loaded.hashB64)).toBe(false);
  });

  it('triggers idle auto-lock strictly after configured timeout', () => {
    const base = 1_000_000;
    expect(
      shouldTriggerAutoLock({
        lockEnabled: true,
        isLocked: false,
        autoLockSeconds: 60,
        lastActivityAt: base,
        nowMs: base + 59_999
      })
    ).toBe(false);

    expect(
      shouldTriggerAutoLock({
        lockEnabled: true,
        isLocked: false,
        autoLockSeconds: 60,
        lastActivityAt: base,
        nowMs: base + 60_000
      })
    ).toBe(true);

    // Manual-only (autoLockSeconds = 0) must never auto-lock
    expect(
      shouldTriggerAutoLock({
        lockEnabled: true,
        isLocked: false,
        autoLockSeconds: 0,
        lastActivityAt: base,
        nowMs: base + 9_999_999
      })
    ).toBe(false);
  });
});
