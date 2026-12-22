import { UPLOAD_CHUNK_BYTES, UPLOAD_MAX_BYTES } from '@/shared/contracts';
import type { MediaAsset } from './types';

const MAX_ATTEMPTS = 4;

/** Uploads in small chunks so the server never holds a whole video, retrying brief interruptions. */
export async function uploadMedia(
  file: File,
  folder: string,
  onProgress?: (percent: number) => void
): Promise<MediaAsset> {
  if (file.size === 0) throw new Error(`${file.name} is empty.`);
  if (file.size > UPLOAD_MAX_BYTES) {
    throw new Error(
      `${file.name} is ${Math.ceil(file.size / 1048576)} MB. The limit is ${UPLOAD_MAX_BYTES / 1048576} MB.`
    );
  }

  let uploadId: string | null = null;
  let offset = 0;
  onProgress?.(0);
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

    let data: { uploadId?: string; asset?: MediaAsset; error?: string } | null = null;
    for (let attempt = 1; ; attempt++) {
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
      if (!retryable || attempt === MAX_ATTEMPTS) {
        throw new Error(
          data?.error || `Could not upload ${file.name}: the server did not respond${status ? ` (${status})` : ''}. Try again in a minute.`
        );
      }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
    }

    offset += chunk.size;
    onProgress?.(Math.round((offset / file.size) * 100));
    if (data.asset) return data.asset;
    if (offset >= file.size || !data.uploadId) throw new Error(`Could not finish uploading ${file.name}.`);
    uploadId = data.uploadId;
  }
}
