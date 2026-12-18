import { describe, expect, it } from 'vitest';
import {
  AVATAR_GRADIENT_PALETTE,
  getAvatarGradient,
  getAvatarInitial,
  resolveAvatarUrl
} from '@/utils/avatar';
import {
  computeMessageGrouping,
  MESSAGE_GROUP_WINDOW_MS
} from '@/utils/messageGrouping';
import type { LocalMessage } from '@/types/message';

function makeMsg(overrides: Partial<LocalMessage> & { id: string; createdAt: number }): LocalMessage {
  const contentType = overrides.contentType ?? 'text';
  return {
    id: overrides.id,
    serverMsgId: `srv_${overrides.id}`,
    peerId: overrides.peerId ?? 2,
    senderId: overrides.senderId ?? 1,
    direction: overrides.direction ?? 'out',
    contentType,
    plaintextPayload: {
      v: 1,
      type: contentType,
      text: `msg-${overrides.id}`,
      reply_to: null,
      burn_ttl: 0,
      view_once: false
    },
    status: overrides.status ?? 'sent',
    replyToId: null,
    burnTtlSeconds: 0,
    burnAt: null,
    isViewOnce: false,
    viewOnceConsumed: false,
    createdAt: overrides.createdAt
  };
}

describe('V1.4 Stage 1: UserAvatar utilities & consecutive message grouping', () => {
  describe('avatar utilities', () => {
    it('resolves relative server avatar URLs, allows http(s)/blob, and rejects dangerous schemes', () => {
      expect(resolveAvatarUrl('/api/v1/users/avatar/7/abc.webp', 'https://chat.example.com/')).toBe(
        'https://chat.example.com/api/v1/users/avatar/7/abc.webp'
      );
      expect(resolveAvatarUrl('https://cdn.example.com/u.png')).toBe('https://cdn.example.com/u.png');
      expect(resolveAvatarUrl('blob:https://localhost/1234')).toBe('blob:https://localhost/1234');
      expect(resolveAvatarUrl('javascript:alert(1)')).toBe('');
      expect(resolveAvatarUrl('data:text/html,<script>alert(1)</script>')).toBe('');
      expect(resolveAvatarUrl('   ')).toBe('');
    });

    it('produces deterministic Morandi/jewel gradients and clean initials', () => {
      const g1 = getAvatarGradient('alice_01');
      const g2 = getAvatarGradient('alice_01');
      expect(g1).toBe(g2);
      expect(AVATAR_GRADIENT_PALETTE).toContain(g1);

      expect(getAvatarInitial('alice')).toBe('A');
      expect(getAvatarInitial('  张三 ')).toBe('张');
      expect(getAvatarInitial('')).toBe('?');
    });
  });

  describe('computeMessageGrouping', () => {
    it('clusters consecutive same-sender messages within 3 minutes and splits beyond 3 minutes', () => {
      const base = new Date(2026, 11, 19, 10, 0, 0).getTime();
      const msgs = [
        makeMsg({ id: 'm1', createdAt: base }),
        makeMsg({ id: 'm2', createdAt: base + 60_000 }),
        makeMsg({ id: 'm3', createdAt: base + 120_000 }),
        // 4 minutes after m3 -> starts a new group
        makeMsg({ id: 'm4', createdAt: base + 120_000 + MESSAGE_GROUP_WINDOW_MS + 60_000 })
      ];

      const groups = computeMessageGrouping(msgs);
      expect(groups[0]).toEqual({
        isFirstInGroup: true,
        isLastInGroup: false,
        isGroupedWithPrev: false,
        isGroupedWithNext: true
      });
      expect(groups[1]).toEqual({
        isFirstInGroup: false,
        isLastInGroup: false,
        isGroupedWithPrev: true,
        isGroupedWithNext: true
      });
      expect(groups[2]).toEqual({
        isFirstInGroup: false,
        isLastInGroup: true,
        isGroupedWithPrev: true,
        isGroupedWithNext: false
      });
      expect(groups[3]).toEqual({
        isFirstInGroup: true,
        isLastInGroup: true,
        isGroupedWithPrev: false,
        isGroupedWithNext: false
      });
    });

    it('breaks groups on sender switch, system/revoked rows, calendar day boundary, or unread divider', () => {
      const day1Late = new Date(2026, 11, 18, 23, 59, 30).getTime();
      const day2Early = new Date(2026, 11, 19, 0, 0, 20).getTime(); // only 50s later, but new calendar day!

      const msgs = [
        makeMsg({ id: 'd1', createdAt: day1Late, senderId: 2, direction: 'in' }),
        makeMsg({ id: 'd2', createdAt: day2Early, senderId: 2, direction: 'in' }),
        makeMsg({ id: 'd3', createdAt: day2Early + 10_000, senderId: 2, direction: 'in' }), // unread divider here
        makeMsg({ id: 'd4', createdAt: day2Early + 20_000, senderId: 2, direction: 'in', status: 'revoked' }),
        makeMsg({ id: 'd5', createdAt: day2Early + 30_000, senderId: 2, direction: 'in' }),
        makeMsg({ id: 'd6', createdAt: day2Early + 40_000, senderId: 1, direction: 'out' })
      ];

      const groups = computeMessageGrouping(msgs, { firstUnreadMsgId: 'd3' });
      // Day boundary splits d1 and d2
      expect(groups[0].isGroupedWithNext).toBe(false);
      expect(groups[1].isGroupedWithPrev).toBe(false);
      // Unread divider splits d2 and d3
      expect(groups[1].isGroupedWithNext).toBe(false);
      expect(groups[2].isGroupedWithPrev).toBe(false);
      // Revoked row d4 never groups
      expect(groups[2].isGroupedWithNext).toBe(false);
      expect(groups[3].isGroupedWithPrev).toBe(false);
      expect(groups[3].isGroupedWithNext).toBe(false);
      // Sender switch splits d5 and d6
      expect(groups[4].isGroupedWithNext).toBe(false);
      expect(groups[5].isGroupedWithPrev).toBe(false);
    });
  });
});
