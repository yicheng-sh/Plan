export type MessageTextToken =
  | { type: 'text'; text: string }
  | { type: 'code_block'; lang: string; code: string }
  | { type: 'inline_code'; code: string }
  | { type: 'link'; url: string; display: string };

const FENCED_BLOCK_RE = /```([a-zA-Z0-9_+#.-]{0,24})[ \t]*\r?\n([\s\S]*?)```/g;
const INLINE_CODE_RE = /`([^`\r\n]+)`/g;
const HTTP_URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;

const TRAILING_PUNCT_RE = /[.,!?;:，。！？；：、）】》」』”’"'\]>]+$/;

function trimUrlTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';

  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === ')') {
      const openCount = (url.match(/\(/g) ?? []).length;
      const closeCount = (url.match(/\)/g) ?? []).length;
      if (closeCount > openCount) {
        url = url.slice(0, -1);
        trailing = `)${trailing}`;
        continue;
      }
      break;
    }
    if (TRAILING_PUNCT_RE.test(last)) {
      url = url.slice(0, -1);
      trailing = `${last}${trailing}`;
      continue;
    }
    break;
  }

  return { url, trailing };
}

function isSafeHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractUrlHostname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.host || rawUrl;
  } catch {
    return rawUrl;
  }
}

function tokenizeLinks(segment: string): MessageTextToken[] {
  if (!segment) return [];
  const tokens: MessageTextToken[] = [];
  let cursor = 0;
  HTTP_URL_RE.lastIndex = 0;

  let match = HTTP_URL_RE.exec(segment);
  while (match !== null) {
    const matchStart = match.index;
    const rawMatch = match[0];

    if (matchStart > cursor) {
      tokens.push({ type: 'text', text: segment.slice(cursor, matchStart) });
    }

    const { url, trailing } = trimUrlTrailingPunctuation(rawMatch);
    if (url && isSafeHttpUrl(url)) {
      tokens.push({ type: 'link', url, display: url });
      if (trailing) {
        tokens.push({ type: 'text', text: trailing });
      }
    } else {
      tokens.push({ type: 'text', text: rawMatch });
    }

    cursor = matchStart + rawMatch.length;
    match = HTTP_URL_RE.exec(segment);
  }

  if (cursor < segment.length) {
    tokens.push({ type: 'text', text: segment.slice(cursor) });
  }
  return tokens;
}

function tokenizeInlineAndLinks(segment: string): MessageTextToken[] {
  if (!segment) return [];
  const tokens: MessageTextToken[] = [];
  let cursor = 0;
  INLINE_CODE_RE.lastIndex = 0;

  let match = INLINE_CODE_RE.exec(segment);
  while (match !== null) {
    const matchStart = match.index;
    if (matchStart > cursor) {
      tokens.push(...tokenizeLinks(segment.slice(cursor, matchStart)));
    }
    tokens.push({ type: 'inline_code', code: match[1] });
    cursor = matchStart + match[0].length;
    match = INLINE_CODE_RE.exec(segment);
  }

  if (cursor < segment.length) {
    tokens.push(...tokenizeLinks(segment.slice(cursor)));
  }
  return tokens;
}

/**
 * Pure lexical tokenizer for safe Vue template rendering (ZERO v-html).
 * Recognizes fenced code blocks, inline code, and strictly http(s) URLs.
 * Never interprets HTML tags or dangerous URI schemes (javascript:, data:, vbscript:).
 */
export function tokenizeMessageText(text: string): MessageTextToken[] {
  if (!text) return [];
  const tokens: MessageTextToken[] = [];
  let cursor = 0;
  FENCED_BLOCK_RE.lastIndex = 0;

  let match = FENCED_BLOCK_RE.exec(text);
  while (match !== null) {
    const matchStart = match.index;
    if (matchStart > cursor) {
      tokens.push(...tokenizeInlineAndLinks(text.slice(cursor, matchStart)));
    }
    const lang = (match[1] || '').trim();
    const rawCode = match[2].replace(/\r?\n$/, '');
    tokens.push({
      type: 'code_block',
      lang,
      code: rawCode
    });
    cursor = matchStart + match[0].length;
    match = FENCED_BLOCK_RE.exec(text);
  }

  if (cursor < text.length) {
    tokens.push(...tokenizeInlineAndLinks(text.slice(cursor)));
  }

  return tokens;
}
