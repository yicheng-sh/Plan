import type { ChatLocalDatabase } from '@/db/index';
import type { LocalConversation } from '@/types/contact';
import type { LocalMessage } from '@/types/message';
import { normalizeRemark, setContactRemark } from '@/utils/contactRemark';
import {
  arrayBufferToBase64,
  arrayBufferToUtf8,
  base64ToArrayBuffer,
  utf8ToArrayBuffer
} from '@/crypto/encoding';

export const HISTORY_BACKUP_FORMAT = 'cipherchat-history-backup' as const;
const DEFAULT_PBKDF2_ITERATIONS = 310000;
const MIN_PASSPHRASE_LENGTH = 8;

export interface EncryptedHistoryBackupFile {
  format: typeof HISTORY_BACKUP_FORMAT;
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt_b64: string;
  iv_b64: string;
  ciphertext_b64: string;
}

interface HistoryBackupPlaintextPayload {
  version: 1;
  userId: number;
  exportedAt: string;
  conversations: LocalConversation[];
  messages: LocalMessage[];
}

export interface HistoryBackupExportResult {
  backup: EncryptedHistoryBackupFile;
  exportedMessages: number;
  exportedConversations: number;
  excludedMessages: number;
}

export interface HistoryBackupImportResult {
  restoredMessages: number;
  skippedMessages: number;
  restoredConversations: number;
}

function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('当前运行环境不支持 WebCrypto API');
  }
  return globalThis.crypto.subtle;
}

async function deriveAesKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const baseKey = await subtle.importKey(
    'raw',
    utf8ToArrayBuffer(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  const saltBuffer = salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256
    },
    false,
    usages
  );
}

function isExpiredBurnMessage(msg: LocalMessage, nowMs: number): boolean {
  return (
    msg.burnTtlSeconds > 0 &&
    typeof msg.burnAt === 'number' &&
    Number.isFinite(msg.burnAt) &&
    msg.burnAt > 0 &&
    msg.burnAt <= nowMs
  );
}

function sanitizeMessageForExport(msg: LocalMessage): LocalMessage {
  const cleaned: LocalMessage = {
    ...msg,
    pendingEnvelope: null
  };
  if (cleaned.isViewOnce && cleaned.viewOnceConsumed) {
    return {
      ...cleaned,
      cryptoProof: undefined,
      plaintextPayload: {
        ...cleaned.plaintextPayload,
        media: undefined
      }
    };
  }
  return cleaned;
}

function sanitizeMessageForImport(msg: LocalMessage): LocalMessage {
  const cleaned = sanitizeMessageForExport(msg);
  if (cleaned.status === 'sending' || cleaned.status === 'queued') {
    return {
      ...cleaned,
      status: 'failed',
      pendingEnvelope: null
    };
  }
  return cleaned;
}

export function formatHistoryBackupFilename(now = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `cipherchat-history-backup-${yyyy}${mm}${dd}-${hh}${min}.json`;
}

/**
 * Exports local conversations & messages encrypted via PBKDF2-SHA256 (310,000 iters) + AES-256-GCM.
 * Strictly excludes expired burn messages, redacts consumed view-once media keys,
 * and NEVER reads or includes private cryptographic identity/session keys.
 */
export async function exportEncryptedHistoryBackup(
  db: ChatLocalDatabase,
  userId: number,
  passphrase: string,
  options?: { iterations?: number; nowMs?: number }
): Promise<HistoryBackupExportResult> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`备份口令长度至少为 ${MIN_PASSPHRASE_LENGTH} 位`);
  }

  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const nowMs = options?.nowMs ?? Date.now();

  const conversations = await db.conversations.toArray();
  const allMessages = await db.messages.toArray();

  const messages: LocalMessage[] = [];
  let excludedMessages = 0;

  for (const msg of allMessages) {
    if (isExpiredBurnMessage(msg, nowMs)) {
      excludedMessages += 1;
      continue;
    }
    messages.push(sanitizeMessageForExport(msg));
  }

  const payload: HistoryBackupPlaintextPayload = {
    version: 1,
    userId,
    exportedAt: new Date(nowMs).toISOString(),
    conversations,
    messages
  };

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const aesKey = await deriveAesKeyFromPassphrase(passphrase, salt, iterations, ['encrypt']);
  const plaintextBuf = utf8ToArrayBuffer(JSON.stringify(payload));
  const encryptedBuf = await getSubtleCrypto().encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plaintextBuf
  );

  return {
    backup: {
      format: HISTORY_BACKUP_FORMAT,
      v: 1,
      kdf: 'PBKDF2-SHA256',
      iterations,
      cipher: 'AES-256-GCM',
      salt_b64: arrayBufferToBase64(salt.buffer),
      iv_b64: arrayBufferToBase64(iv.buffer),
      ciphertext_b64: arrayBufferToBase64(encryptedBuf)
    },
    exportedMessages: messages.length,
    exportedConversations: conversations.length,
    excludedMessages
  };
}

/**
 * Decrypts and idempotently merges an encrypted chat history backup into IndexedDB.
 * Validates account ownership (userId) and AES-GCM authentication tag; skips existing message IDs
 * and expired burn messages without overwriting newer local records.
 */
export async function importEncryptedHistoryBackup(
  db: ChatLocalDatabase,
  expectedUserId: number,
  backup: EncryptedHistoryBackupFile,
  passphrase: string,
  options?: { nowMs?: number }
): Promise<HistoryBackupImportResult> {
  if (
    !backup ||
    backup.format !== HISTORY_BACKUP_FORMAT ||
    backup.v !== 1 ||
    backup.cipher !== 'AES-256-GCM' ||
    !backup.salt_b64 ||
    !backup.iv_b64 ||
    !backup.ciphertext_b64
  ) {
    throw new Error('聊天记录备份文件格式无效或不受支持');
  }
  if (!passphrase) {
    throw new Error('请输入备份解密口令');
  }

  const nowMs = options?.nowMs ?? Date.now();
  const salt = new Uint8Array(base64ToArrayBuffer(backup.salt_b64));
  const iv = new Uint8Array(base64ToArrayBuffer(backup.iv_b64));
  const ciphertextBuf = base64ToArrayBuffer(backup.ciphertext_b64);
  const iterations = backup.iterations > 0 ? backup.iterations : DEFAULT_PBKDF2_ITERATIONS;

  const aesKey = await deriveAesKeyFromPassphrase(passphrase, salt, iterations, ['decrypt']);

  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await getSubtleCrypto().decrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      ciphertextBuf
    );
  } catch {
    throw new Error('备份解密失败：口令错误或备份文件已被篡改');
  }

  const payload = JSON.parse(arrayBufferToUtf8(decryptedBuf)) as HistoryBackupPlaintextPayload;
  if (
    payload.version !== 1 ||
    !Array.isArray(payload.conversations) ||
    !Array.isArray(payload.messages)
  ) {
    throw new Error('聊天记录备份内容已损坏');
  }
  if (expectedUserId > 0 && payload.userId !== expectedUserId) {
    throw new Error('该聊天记录备份属于其他账号，无法导入当前账号');
  }

  let restoredMessages = 0;
  let skippedMessages = 0;
  let restoredConversations = 0;

  await db.transaction('rw', db.conversations, db.messages, async () => {
    for (const conv of payload.conversations) {
      if (!conv || typeof conv.peerId !== 'number') continue;
      const incomingRemark = normalizeRemark(conv.remark);
      const existing = await db.conversations.get(conv.peerId);
      if (!existing) {
        await db.conversations.put({
          ...conv,
          remark: incomingRemark || undefined
        });
        restoredConversations += 1;
      } else {
        const mergedUpdates: Partial<LocalConversation> = {};
        if (conv.lastMsgAt > existing.lastMsgAt) {
          mergedUpdates.lastMsgPreview = conv.lastMsgPreview || existing.lastMsgPreview;
          mergedUpdates.lastMsgAt = conv.lastMsgAt;
        }
        if (!existing.remark && incomingRemark) {
          mergedUpdates.remark = incomingRemark;
        }
        if (Object.keys(mergedUpdates).length > 0) {
          await db.conversations.update(conv.peerId, mergedUpdates);
        }
      }
      if (incomingRemark && expectedUserId > 0) {
        setContactRemark(expectedUserId, conv.peerId, incomingRemark);
      }
    }

    for (const rawMsg of payload.messages) {
      if (!rawMsg || typeof rawMsg.id !== 'string' || typeof rawMsg.peerId !== 'number') {
        skippedMessages += 1;
        continue;
      }
      if (isExpiredBurnMessage(rawMsg, nowMs)) {
        skippedMessages += 1;
        continue;
      }
      const existing = await db.messages.get(rawMsg.id);
      if (existing) {
        skippedMessages += 1;
        continue;
      }
      await db.messages.put(sanitizeMessageForImport(rawMsg));
      restoredMessages += 1;
    }
  });

  return {
    restoredMessages,
    skippedMessages,
    restoredConversations
  };
}
