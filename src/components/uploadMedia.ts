import { UPLOAD_CHUNK_BYTES, UPLOAD_MAX_BYTES, UPLOAD_MAX_IMAGE_BYTES } from '@/shared/contracts';
import type { MediaAsset } from './types';

/** Waits of 1, 2, 4, 8, 15 and 15 seconds: long enough for the server to restart during an update. */
const RETRY_SECONDS = [1, 2, 4, 8, 15, 15];

interface UploadReply {
  uploadId?: string;
  receivedBytes?: number;
  asset?: MediaAsset;
  error?: string;
}

/** Remembers an unfinished upload, so choosing the same file again after a closed tab carries on. */
const resumeKey = (file: File) => `ovp-upload:${file.name}:${file.size}:${file.lastModified}`;
const memory = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, id: string | null) {
    try {
      if (id) localStorage.setItem(key, id);
      else localStorage.removeItem(key);
    } catch {
      // Private browsing. Uploading still works, only without resuming later.
    }
  },
};

/** What the server already has, or null when it has nothing to continue from. */
async function serverProgress(uploadId: string): Promise<UploadReply | null> {
  const res = await fetch(`/api/v1/media?uploadId=${encodeURIComponent(uploadId)}`).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as UploadReply | null) : null;
}

/** Uploads in small chunks so the server never holds a whole video, retrying brief interruptions. */
export async function uploadMedia(
  file: File,
  folder: string,
  onProgress?: (percent: number) => void,
  retrySeconds: readonly number[] = RETRY_SECONDS
): Promise<MediaAsset> {
  if (file.size === 0) throw new Error(`${file.name} is empty.`);
  const limit = file.type.startsWith('image/') ? UPLOAD_MAX_IMAGE_BYTES : UPLOAD_MAX_BYTES;
  if (file.size > limit) {
    throw new Error(`${file.name} is ${Math.ceil(file.size / 1048576)} MB. The limit is ${limit / 1048576} MB.`);
  }

  const key = resumeKey(file);
  let uploadId = memory.get(key);
  let offset = 0;
  if (uploadId) {
    const earlier = await serverProgress(uploadId);
    if (earlier && !earlier.asset && earlier.receivedBytes! <= file.size) {
      // The last byte is always sent again, because receiving it is what finishes the file.
      offset = Math.min(earlier.receivedBytes!, file.size - 1);
    } else {
      uploadId = null;
      memory.set(key, null);
    }
  }

  const report = () => onProgress?.(Math.round((offset / file.size) * 100));
  report();
  for (;;) {
    const chunk = file.slice(offset, offset + UPLOAD_CHUNK_BYTES);
    const params = new URLSearchParams({
      filename: file.name,
      type: file.type,
      folder,
      total: String(file.size),
      offset: String(offset),
    });
    if (uploadId) params.set('uploadId', uploadId);

    let data: UploadReply | null = null;
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      try {
        const res: Response = await fetch(`/api/v1/media?${params}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
        });
        status = res.status;
        data = await res.json().catch(() => null);
        if (res.ok && data) break;
      } catch {
        // Connection dropped; retried below.
      }
      const retryable = status === 0 || status === 429 || status >= 500 || (status < 400 && !data);
      if (!retryable || attempt >= retrySeconds.length) {
        if (!retryable) memory.set(key, null);
        throw new Error(
          data?.error ||
            `Could not upload ${file.name}: the server did not respond${status ? ` (${status})` : ''}. Choose the same file again to carry on from ${Math.round((offset / file.size) * 100)}%.`
        );
      }
      await new Promise((r) => setTimeout(r, 1000 * retrySeconds[attempt]!));
    }

    offset += chunk.size;
    report();
    if (data.asset) {
      memory.set(key, null);
      return data.asset;
    }
    if (offset >= file.size || !data.uploadId) throw new Error(`Could not finish uploading ${file.name}.`);
    if (uploadId !== data.uploadId) memory.set(key, data.uploadId);
    uploadId = data.uploadId;
  }
}
