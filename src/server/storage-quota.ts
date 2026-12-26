import { randomId } from './crypto';
import type { DbClient } from './db';
import { MediaInputError, getUploadedBytes } from './media';

const MB = 1024 * 1024;

/** The limit for every team without one of its own. Null: no limit. */
export function defaultQuotaBytes(raw = process.env.WORKSPACE_STORAGE_QUOTA_MB): number | null {
  const value = raw?.trim();
  if (!value) return null;
  // A typo must not quietly mean "no limit".
  if (!/^\d+$/.test(value)) throw new Error('WORKSPACE_STORAGE_QUOTA_MB must be a whole number of megabytes.');
  return Number(value) * MB;
}

export interface StorageUsage {
  /** Finished files plus the full size of uploads that are still running. */
  usedBytes: number;
  quotaBytes: number | null;
}

export async function storageUsage(db: DbClient, workspaceId: string): Promise<StorageUsage> {
  const res = await db.query<{ quota: string | null; used: string }>(
    `SELECT w.storage_quota_bytes::text AS quota,
            ((SELECT COALESCE(SUM(bytes::bigint), 0) FROM media_assets WHERE workspace_id = w.id)
           + (SELECT COALESCE(SUM(total_bytes), 0) FROM media_uploads
              WHERE workspace_id = w.id AND updated_at > NOW() - INTERVAL '24 hours'))::text AS used
     FROM workspaces w WHERE w.id = $1`,
    [workspaceId]
  );
  const row = res.rows[0];
  return { usedBytes: Number(row?.used ?? 0), quotaBytes: row?.quota != null ? Number(row.quota) : defaultQuotaBytes() };
}

const readable = (bytes: number) => `${Math.ceil(bytes / MB).toLocaleString('en-US')} MB`;

/**
 * Sets the space for an upload aside before its first byte is stored, one upload of a team at a time, so
 * several at once cannot pass the limit together. Unfinished uploads give their space back after a day.
 */
export async function reserveUpload(
  db: DbClient,
  input: { workspaceId: string; uploadId: string | null; totalBytes: number }
): Promise<{ uploadId: string; isNew: boolean }> {
  const { workspaceId, uploadId, totalBytes } = input;
  if (uploadId) {
    const known = await db.query<{ total: string }>(
      `UPDATE media_uploads SET updated_at = NOW() WHERE id = $1 AND workspace_id = $2 RETURNING total_bytes::text AS total`,
      [uploadId, workspaceId]
    );
    if (known.rows[0]) {
      if (Number(known.rows[0].total) !== totalBytes) throw new MediaInputError('The file size changed during the upload.');
      return { uploadId, isNew: false };
    }
    // Started before this version, or paused for more than a day.
    if (getUploadedBytes(workspaceId, uploadId) === null) {
      throw new MediaInputError('This upload was interrupted. Please upload the file again.', 409);
    }
  }
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 1) throw new MediaInputError('The file size is missing.');
  return db.transaction(async (tx) => {
    await tx.query('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId]);
    await tx.query(`DELETE FROM media_uploads WHERE updated_at < NOW() - INTERVAL '24 hours'`);
    const { usedBytes, quotaBytes } = await storageUsage(tx, workspaceId);
    if (quotaBytes !== null && usedBytes + totalBytes > quotaBytes) {
      throw new MediaInputError(
        `This file needs ${readable(totalBytes)}, but your team uses ${readable(usedBytes)} of its ${readable(quotaBytes)}. Unfinished uploads count too. Delete files in Media to make room.`,
        413
      );
    }
    const id = uploadId ?? randomId('med');
    await tx.query('INSERT INTO media_uploads (id, workspace_id, total_bytes) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [
      id, workspaceId, totalBytes,
    ]);
    return { uploadId: id, isNew: true };
  });
}

export async function releaseUpload(db: DbClient, workspaceId: string, uploadId: string): Promise<void> {
  await db.query('DELETE FROM media_uploads WHERE id = $1 AND workspace_id = $2', [uploadId, workspaceId]);
}
