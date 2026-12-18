import type { LocalMessage } from '@/types/message';

export const MESSAGE_GROUP_WINDOW_MS = 3 * 60 * 1000;

export interface MessageGroupMeta {
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  isGroupedWithPrev: boolean;
  isGroupedWithNext: boolean;
}

function isGroupableMessage(msg: LocalMessage): boolean {
  return msg.contentType !== 'system' && msg.status !== 'revoked';
}

function sameCalendarDay(aMs: number, bMs: number): boolean {
  const a = new Date(aMs);
  const b = new Date(bMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Computes consecutive message grouping metadata for Telegram / Apple Messages bubble clustering.
 * Two adjacent messages join the same group when:
 * - Both are regular (non-system, non-revoked) messages
 * - They share the same direction and senderId
 * - They fall on the same calendar day (no date divider between them)
 * - No unread divider separates them (`next.id !== firstUnreadMsgId`)
 * - The elapsed time between them is <= `windowMs` (default 3 minutes)
 */
export function computeMessageGrouping(
  messages: readonly LocalMessage[],
  options?: { firstUnreadMsgId?: string | null; windowMs?: number }
): MessageGroupMeta[] {
  const windowMs = options?.windowMs ?? MESSAGE_GROUP_WINDOW_MS;
  const firstUnreadMsgId = options?.firstUnreadMsgId ?? null;

  const canCluster = (prev: LocalMessage | undefined, curr: LocalMessage | undefined): boolean => {
    if (!prev || !curr) return false;
    if (!isGroupableMessage(prev) || !isGroupableMessage(curr)) return false;
    if (firstUnreadMsgId && curr.id === firstUnreadMsgId) return false;
    if (prev.direction !== curr.direction || prev.senderId !== curr.senderId) return false;
    if (!sameCalendarDay(prev.createdAt, curr.createdAt)) return false;
    const delta = curr.createdAt - prev.createdAt;
    return delta >= 0 && delta <= windowMs;
  };

  return messages.map((msg, idx) => {
    const groupedPrev = canCluster(messages[idx - 1], msg);
    const groupedNext = canCluster(msg, messages[idx + 1]);
    return {
      isFirstInGroup: !groupedPrev,
      isLastInGroup: !groupedNext,
      isGroupedWithPrev: groupedPrev,
      isGroupedWithNext: groupedNext
    };
  });
}
