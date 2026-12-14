import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decryptMediaBytes,
  encryptMediaBytes,
  MediaIntegrityError
} from '@/crypto/mediaCrypto';
import { ChatLocalDatabase } from '@/db/index';
import { MessageDAO } from '@/db/messageDao';
import type { LocalMessage } from '@/types/message';

describe('Module 6: WebCrypto AES-256-GCM Media Encryption & SHA-256 Tamper Detection', () => {
  it('encrypts and decrypts binary media bytes losslessly with unique random keys/IVs', async () => {
    const raw = new Uint8Array(4096);
    for (let i = 0; i < raw.length; i += 1) {
      raw[i] = (i * 31) % 256;
    }

    const enc1 = await encryptMediaBytes(raw.buffer);
    const enc2 = await encryptMediaBytes(raw.buffer);

    // Every encryption generates fresh random fileKey & IV
    expect(enc1.fileKeyB64).not.toBe(enc2.fileKeyB64);
    expect(enc1.ivB64).not.toBe(enc2.ivB64);
    expect(enc1.sha256Hex).not.toBe(enc2.sha256Hex);
    expect(enc1.sha256Hex).toMatch(/^[a-f0-9]{64}$/);

    // Ciphertext must not equal plaintext (includes 16-byte GCM tag)
    expect(enc1.ciphertext.byteLength).toBe(raw.byteLength + 16);

    const decryptedBuf = await decryptMediaBytes(
      enc1.ciphertext.buffer.slice(
        enc1.ciphertext.byteOffset,
        enc1.ciphertext.byteOffset + enc1.ciphertext.byteLength
      ) as ArrayBuffer,
      {
        fileKeyB64: enc1.fileKeyB64,
        ivB64: enc1.ivB64,
        expectedSha256Hex: enc1.sha256Hex
      }
    );

    expect(new Uint8Array(decryptedBuf)).toEqual(raw);
  });

  it('rejects ciphertext tampered by even a single bit via SHA-256 check', async () => {
    const plaintext = new TextEncoder().encode('Confidential PDF Document Payload 2026');
    const enc = await encryptMediaBytes(
      plaintext.buffer.slice(plaintext.byteOffset, plaintext.byteOffset + plaintext.byteLength) as ArrayBuffer
    );

    const tampered = new Uint8Array(enc.ciphertext);
    tampered[0] ^= 0x01;

    await expect(
      decryptMediaBytes(tampered.buffer, {
        fileKeyB64: enc.fileKeyB64,
        ivB64: enc.ivB64,
        expectedSha256Hex: enc.sha256Hex
      })
    ).rejects.toThrow(MediaIntegrityError);
  });

  it('rejects wrong fileKey via AES-256-GCM authentication tag', async () => {
    const plaintext = new TextEncoder().encode('Secret Image Bytes');
    const enc = await encryptMediaBytes(
      plaintext.buffer.slice(plaintext.byteOffset, plaintext.byteOffset + plaintext.byteLength) as ArrayBuffer
    );
    const otherEnc = await encryptMediaBytes(
      plaintext.buffer.slice(plaintext.byteOffset, plaintext.byteOffset + plaintext.byteLength) as ArrayBuffer
    );

    await expect(
      decryptMediaBytes(
        enc.ciphertext.buffer.slice(
          enc.ciphertext.byteOffset,
          enc.ciphertext.byteOffset + enc.ciphertext.byteLength
        ) as ArrayBuffer,
        {
          fileKeyB64: otherEnc.fileKeyB64,
          ivB64: enc.ivB64,
          expectedSha256Hex: enc.sha256Hex
        }
      )
    ).rejects.toThrow(MediaIntegrityError);
  });

  it('rejects empty buffers', async () => {
    await expect(encryptMediaBytes(new ArrayBuffer(0))).rejects.toThrow();
  });
});

describe('Module 6: View-Once image permanent key destruction in IndexedDB', () => {
  let db: ChatLocalDatabase;

  beforeEach(() => {
    db = new ChatLocalDatabase(`ViewOnceDB_${Date.now()}_${Math.random().toString(16).slice(2)}`);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('strips decryption key & media metadata permanently on consumeViewOnceMedia', async () => {
    const dao = new MessageDAO(db);
    const msg: LocalMessage = {
      id: 'vo-img-1',
      serverMsgId: 'srv-vo-1',
      peerId: 7,
      senderId: 7,
      direction: 'in',
      contentType: 'image',
      plaintextPayload: {
        v: 1,
        type: 'image',
        text: '',
        reply_to: null,
        burn_ttl: 0,
        view_once: true,
        media: {
          object_key: 'abc-123.enc',
          file_key_b64: 'c2VjcmV0LWtleQ==',
          iv_b64: 'aXYtMTIz',
          sha256: 'deadbeef',
          mime: 'image/webp',
          name: 'secret.webp',
          size: 12345
        }
      },
      status: 'delivered',
      replyToId: null,
      burnTtlSeconds: 0,
      burnAt: null,
      isViewOnce: true,
      viewOnceConsumed: false,
      createdAt: Date.now()
    };

    await dao.put(msg);
    await dao.consumeViewOnceMedia('vo-img-1');

    // Re-read via fresh DAO instance (simulating page reload)
    const freshDao = new MessageDAO(db);
    const reloaded = await freshDao.getById('vo-img-1');
    expect(reloaded?.viewOnceConsumed).toBe(true);
    expect(reloaded?.plaintextPayload.media).toBeUndefined();
  });
});
