export interface OneTimePreKeyDTO {
  key_id: number;
  public_key: string;
}

export interface UploadKeyBundlePayload {
  registration_id?: number;
  identity_pub_key?: string;
  signed_prekey_id?: number;
  signed_prekey_pub?: string;
  signed_prekey_sig?: string;
  one_time_prekeys?: OneTimePreKeyDTO[];
}

export interface PreKeyBundleResponse {
  user_id: number;
  registration_id: number;
  identity_pub_key: string;
  signed_prekey_id: number;
  signed_prekey_pub: string;
  signed_prekey_sig: string;
  one_time_prekey?: OneTimePreKeyDTO | null;
}

export interface PreKeyCountResponse {
  remaining_count: number;
}

export interface IdentityStoreRecord {
  key: string;
  value: string;
}

export interface SignalSessionRecord {
  address: string;
  record: string;
}

export interface EncryptedKeyBackupFile {
  format: 'cipherchat-key-backup';
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt_b64: string;
  iv_b64: string;
  ciphertext_b64: string;
}

export interface SafetyNumberInfo {
  digits: string;
  groups: string[];
  qrDataUrl: string;
  peerIdentityPubB64: string;
}
