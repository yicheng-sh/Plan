import axios from 'axios';
import { httpClient } from '@/api/http';
import type { ApiEnvelope } from '@/types/auth';

export interface PresignUploadResponse {
  object_key: string;
  upload_url: string;
  expires_at: string;
}

export interface PresignDownloadResponse {
  object_key: string;
  download_url: string;
  size_bytes: number;
  expires_at: string;
}

export async function requestPresignUpload(sizeBytes: number): Promise<PresignUploadResponse> {
  const res = await httpClient.post<ApiEnvelope<PresignUploadResponse>>('/media/presign-upload', {
    size_bytes: sizeBytes
  });
  return res.data.data;
}

export async function requestPresignDownload(objectKey: string): Promise<PresignDownloadResponse> {
  const res = await httpClient.get<ApiEnvelope<PresignDownloadResponse>>(
    `/media/presign-download/${encodeURIComponent(objectKey)}`
  );
  return res.data.data;
}

export async function uploadEncryptedBlob(
  uploadUrl: string,
  ciphertext: Uint8Array,
  onProgress?: (percent: number) => void
): Promise<void> {
  const blob = new Blob([ciphertext.buffer.slice(ciphertext.byteOffset, ciphertext.byteOffset + ciphertext.byteLength) as ArrayBuffer], {
    type: 'application/octet-stream'
  });
  await axios.put(uploadUrl, blob, {
    headers: {
      'Content-Type': 'application/octet-stream'
    },
    timeout: 120000,
    onUploadProgress: (evt) => {
      if (onProgress && evt.total && evt.total > 0) {
        onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    }
  });
}

export async function downloadEncryptedBlob(
  downloadUrl: string,
  onProgress?: (percent: number) => void
): Promise<ArrayBuffer> {
  const res = await axios.get<ArrayBuffer>(downloadUrl, {
    responseType: 'arraybuffer',
    timeout: 120000,
    onDownloadProgress: (evt) => {
      if (onProgress && evt.total && evt.total > 0) {
        onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    }
  });
  return res.data;
}
