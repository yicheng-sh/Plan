import type { ChatLocalDatabase } from '@/db/index';
import type {
  EncryptedKeyBackupFile,
  IdentityStoreRecord,
  SignalSessionRecord
} from '@/types/crypto';
import {
  arrayBufferToBase64,
  arrayBufferToUtf8,
  base64ToArrayBuffer,
  utf8ToArrayBuffer
} from '@/crypto/encoding';

const DEFAULT_PBKDF2_ITERATIONS = 310000;
const MIN_PASSPHRASE_LENGTH = 8;

interface BackupPlaintextPayload {
  version: 1;
  userId: number;
  exportedAt: string;
  identity: IdentityStoreRecord[];
  signalSessions: SignalSessionRecord[];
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

/**
 * Encrypts local IndexedDB `identity` and `signal_sessions` tables using WebCrypto
 * PBKDF2-SHA256 + AES-256-GCM for user-controlled offline backup.
 */
export async function exportEncryptedKeyBackup(
  db: ChatLocalDatabase,
  userId: number,
  passphrase: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS
): Promise<EncryptedKeyBackupFile> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`备份口令长度至少为 ${MIN_PASSPHRASE_LENGTH} 位`);
  }

  const identity = await db.identity.toArray();
  const signalSessions = await db.signal_sessions.toArray();
  if (identity.length === 0) {
    throw new Error('当前本地没有可导出的加密密钥');
  }

  const payload: BackupPlaintextPayload = {
    version: 1,
    userId,
    exportedAt: new Date().toISOString(),
    identity,
    signalSessions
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
    format: 'cipherchat-key-backup',
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'AES-256-GCM',
    salt_b64: arrayBufferToBase64(salt.buffer),
    iv_b64: arrayBufferToBase64(iv.buffer),
    ciphertext_b64: arrayBufferToBase64(encryptedBuf)
  };
}

/**
 * Decrypts and restores an encrypted backup JSON file into local IndexedDB `identity` & `signal_sessions`.
 */
export async function importEncryptedKeyBackup(
  db: ChatLocalDatabase,
  expectedUserId: number,
  backup: EncryptedKeyBackupFile,
  passphrase: string
): Promise<{ identityCount: number; sessionCount: number }> {
  if (
    !backup ||
    backup.format !== 'cipherchat-key-backup' ||
    backup.v !== 1 ||
    backup.cipher !== 'AES-256-GCM' ||
    !backup.salt_b64 ||
    !backup.iv_b64 ||
    !backup.ciphertext_b64
  ) {
    throw new Error('备份文件格式无效或不受支持');
  }
  if (!passphrase) {
    throw new Error('请输入备份解密口令');
  }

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

  const payload = JSON.parse(arrayBufferToUtf8(decryptedBuf)) as BackupPlaintextPayload;
  if (payload.version !== 1 || !Array.isArray(payload.identity) || !Array.isArray(payload.signalSessions)) {
    throw new Error('备份数据内容损坏');
  }
  if (expectedUserId > 0 && payload.userId !== expectedUserId) {
    throw new Error('该密钥备份属于其他账号，无法导入当前账号');
  }

  await db.transaction('rw', db.identity, db.signal_sessions, async () => {
    await db.identity.clear();
    await db.signal_sessions.clear();
    if (payload.identity.length > 0) {
      await db.identity.bulkPut(payload.identity);
    }
    if (payload.signalSessions.length > 0) {
      await db.signal_sessions.bulkPut(payload.signalSessions);
    }
  });

  return {
    identityCount: payload.identity.length,
    sessionCount: payload.signalSessions.length
  };
}
