import { onBeforeUnmount, onMounted, ref } from 'vue';
import { getChatLocalDB, type ChatLocalDatabase } from '@/db/index';
import { MessageDAO } from '@/db/messageDao';
import type { LocalMessage } from '@/types/message';
import { logger } from '@/utils/logger';

export interface BurnDurationOption {
  seconds: number;
  label: string;
  shortLabel: string;
  compactLabel: string;
}

export const DEFAULT_QUICK_BURN_SECONDS = 3;

export const BURN_DURATION_OPTIONS: BurnDurationOption[] = [
  { seconds: 0, label: '关闭阅后即焚', shortLabel: '关闭', compactLabel: '' },
  { seconds: 3, label: '3 秒后销毁', shortLabel: '3 秒', compactLabel: '3s' },
  { seconds: 5, label: '5 秒后销毁', shortLabel: '5 秒', compactLabel: '5s' },
  { seconds: 10, label: '10 秒后销毁', shortLabel: '10 秒', compactLabel: '10s' },
  { seconds: 30, label: '30 秒后销毁', shortLabel: '30 秒', compactLabel: '30s' },
  { seconds: 60, label: '1 分钟后销毁', shortLabel: '1 分钟', compactLabel: '1m' },
  { seconds: 3600, label: '1 小时后销毁', shortLabel: '1 小时', compactLabel: '1h' },
  { seconds: 86400, label: '24 小时后销毁', shortLabel: '24 小时', compactLabel: '24h' }
];

/**
 * Always computes expiration strictly against the local device clock (`localNowMs`),
 * preventing remote clock skew from causing premature or instant expiration.
 */
export function computeLocalBurnAt(burnTtlSeconds: number, localNowMs = Date.now()): number | null {
  if (burnTtlSeconds <= 0) return null;
  return localNowMs + burnTtlSeconds * 1000;
}

export function formatBurnCompact(seconds: number): string {
  const matched = BURN_DURATION_OPTIONS.find((o) => o.seconds === seconds);
  if (matched) return matched.compactLabel;
  if (seconds <= 0) return '';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)}m`;
  return `${Math.ceil(seconds / 3600)}h`;
}

export function formatBurnDuration(seconds: number): string {
  const matched = BURN_DURATION_OPTIONS.find((o) => o.seconds === seconds);
  if (matched) return matched.shortLabel;
  if (seconds <= 0) return '关闭';
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} 分钟`;
  return `${Math.ceil(seconds / 3600)} 小时`;
}

export function formatBurnRemaining(burnAt: number | null, burnTtlSeconds: number, nowMs: number): string {
  if (burnTtlSeconds <= 0) return '';
  if (burnAt === null) {
    return formatBurnDuration(burnTtlSeconds);
  }
  const remainSec = Math.max(0, Math.ceil((burnAt - nowMs) / 1000));
  if (remainSec < 60) return `${remainSec}s`;
  if (remainSec < 3600) {
    const m = Math.floor(remainSec / 60);
    const s = remainSec % 60;
    return `${m}m${s > 0 ? `${s}s` : ''}`;
  }
  const h = Math.floor(remainSec / 3600);
  const m = Math.floor((remainSec % 3600) / 60);
  return `${h}h${m > 0 ? `${m}m` : ''}`;
}

/**
 * Pure testable sweep function: finds expired messages (`burnAt <= nowMs`), physically
 * deletes them from IndexedDB, and notifies the caller to evict memory & revoke ObjectURLs.
 */
export async function sweepExpiredMessages(
  db: ChatLocalDatabase,
  nowMs: number,
  onExpired?: (expired: LocalMessage[]) => Promise<void> | void
): Promise<LocalMessage[]> {
  const msgDAO = new MessageDAO(db);
  const expired = await msgDAO.purgeExpiredBurnMessages(nowMs);
  if (expired.length > 0) {
    logger.info('burn_timer', 'sweep', '已物理销毁到期阅后即焚消息', {
      count: expired.length
    });
    if (onExpired) {
      await onExpired(expired);
    }
  }
  return expired;
}

const sharedNowTick = ref<number>(Date.now());

export function useBurnNowTick() {
  return sharedNowTick;
}

/**
 * Composable started at the authenticated workspace level:
 * ticks every 1s to update countdown badges and physically delete expired burn messages.
 */
export function useBurnTimer(
  getUserId: () => number | null | undefined,
  onExpired: (expired: LocalMessage[]) => Promise<void> | void
) {
  let timer: ReturnType<typeof setInterval> | null = null;
  let sweeping = false;

  const runSweep = async (): Promise<void> => {
    const now = Date.now();
    sharedNowTick.value = now;
    const userId = getUserId();
    if (!userId || sweeping) return;

    sweeping = true;
    try {
      const db = getChatLocalDB(userId);
      await sweepExpiredMessages(db, now, onExpired);
    } catch (err) {
      logger.warn('burn_timer', 'sweep', '扫描阅后即焚消息异常', { user_id: userId }, err);
    } finally {
      sweeping = false;
    }
  };

  onMounted(() => {
    void runSweep();
    timer = setInterval(() => {
      void runSweep();
    }, 1000);
  });

  onBeforeUnmount(() => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  });

  return {
    nowTick: sharedNowTick,
    runSweep
  };
}
