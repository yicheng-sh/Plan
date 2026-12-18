import type { MessagePlaintext, MessageReactionPayload } from '@/types/message';

function parseReaction(raw: unknown): MessageReactionPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Record<string, unknown>;
  const targetId = typeof candidate.target_msg_id === 'string' ? candidate.target_msg_id.trim() : '';
  const emoji = typeof candidate.emoji === 'string' ? candidate.emoji.trim() : '';
  const action = candidate.action;
  if (!targetId || !emoji || (action !== 'add' && action !== 'remove')) {
    return undefined;
  }
  return {
    target_msg_id: targetId,
    emoji,
    action
  };
}

/**
 * Shared validator & parser for decrypted MessagePlaintext JSON payloads.
 * Guarantees SignalCryptoProvider and PassthroughCryptoProvider forward every protocol field identically.
 */
export function parseDecryptedPlaintext(json: string): MessagePlaintext {
  const parsed = JSON.parse(json) as Partial<MessagePlaintext>;
  if (!parsed || parsed.v !== 1 || typeof parsed.type !== 'string') {
    throw new Error('解密后的消息结构不合法');
  }
  const editTargetId =
    typeof parsed.edit_target_id === 'string' && parsed.edit_target_id.trim().length > 0
      ? parsed.edit_target_id.trim()
      : undefined;
  const reaction = parseReaction(parsed.reaction);
  const pinTargetId =
    parsed.pin_target_id === null
      ? null
      : typeof parsed.pin_target_id === 'string' && parsed.pin_target_id.trim().length > 0
        ? parsed.pin_target_id.trim()
        : undefined;

  return {
    v: 1,
    type: parsed.type,
    text: typeof parsed.text === 'string' ? parsed.text : '',
    reply_to: typeof parsed.reply_to === 'string' ? parsed.reply_to : null,
    burn_ttl: typeof parsed.burn_ttl === 'number' ? parsed.burn_ttl : 0,
    view_once: Boolean(parsed.view_once),
    media: parsed.media,
    edit_target_id: editTargetId,
    reaction,
    pin_target_id: pinTargetId
  };
}
