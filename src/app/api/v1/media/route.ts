import type { NextRequest } from 'next/server';
import { getDb, type DbClient } from '@/server/db';
import type { AuthenticatedContext } from '@/server/auth';
import {
  API_LINK_SECONDS,
  MediaInputError,
  appendUploadChunk,
  deleteStoredMedia,
  discardUpload,
  getUploadedBytes,
  memberMediaPath,
  signedMediaUrl,
} from '@/server/media';
import { releaseUpload, reserveUpload, storageUsage } from '@/server/storage-quota';
import { UPLOAD_CHUNK_BYTES } from '@/shared/contracts';
import { fail, handleRouteError, ok, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const folder = req.nextUrl.searchParams.get('folder');

    // Lets an interrupted upload carry on from where it stopped.
    const uploadId = req.nextUrl.searchParams.get('uploadId');
    if (uploadId) {
      const asset = await findAsset(db, guard.ctx, uploadId);
      const receivedBytes = asset ? asset.bytes : getUploadedBytes(guard.ctx.workspace.id, uploadId);
      if (receivedBytes === null) return fail('There is no unfinished upload with this id.', 404);
      return ok({ uploadId, receivedBytes, ...(asset ? { asset } : {}) });
    }

    const res = await db.query<StoredRow>(
      `SELECT id, filename, mime_type, kind, bytes, width, height, duration_seconds,
              storage_driver, storage_key, public_url, folder, tags, alt_text, created_at
       FROM media_assets
       WHERE workspace_id = $1 AND ($2::text IS NULL OR folder = $2)
       ORDER BY created_at DESC`,
      [guard.ctx.workspace.id, folder || null]
    );

    return ok({
      assets: await Promise.all(res.rows.map((row) => presentAsset(guard.ctx, row))),
      storage: await storageUsage(db, guard.ctx.workspace.id),
    });
  } catch (err) {
    if (err instanceof MediaInputError) return fail(err.message, err.status);
    return handleRouteError(err);
  }
}

interface StoredRow {
  id: string;
  bytes: number;
  storage_driver: string;
  storage_key: string;
  public_url: string;
  [column: string]: unknown;
}

/** People get an address that works with their session, API clients one that expires. */
async function presentAsset(ctx: AuthenticatedContext, row: StoredRow) {
  const { storage_key, ...asset } = row;
  const location = { storageDriver: row.storage_driver, storageKey: storage_key, publicUrl: row.public_url };
  if (ctx.authMethod !== 'api_key') return { ...asset, public_url: memberMediaPath(location) };
  return {
    ...asset,
    public_url: await signedMediaUrl(location, API_LINK_SECONDS),
    public_url_expires_at: new Date(Date.now() + API_LINK_SECONDS * 1000).toISOString(),
  };
}

async function findAsset(db: DbClient, ctx: AuthenticatedContext, id: string) {
  const res = await db.query<StoredRow>(
    `SELECT id, filename, mime_type, kind, bytes, storage_driver, storage_key, public_url, folder, alt_text
     FROM media_assets WHERE id = $1 AND workspace_id = $2`,
    [id, ctx.workspace.id]
  );
  return res.rows[0] ? presentAsset(ctx, res.rows[0]) : null;
}

/** Multipart framing around one file of at most UPLOAD_CHUNK_BYTES. */
const MULTIPART_MAX_BYTES = UPLOAD_CHUNK_BYTES + 64 * 1024;

/**
 * Two ways to upload:
 * - Raw chunks (any size up to the limit): body is the bytes, with filename, type, total, offset
 *   and, after the first chunk, uploadId in the query. The last chunk returns the asset.
 * - Multipart form (small files only), kept for existing API clients.
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;

    const declared = Number(req.headers.get('content-length'));
    if (!Number.isFinite(declared) || declared <= 0) return fail('Content-Length is required.', 411);
    const isMultipart = (req.headers.get('content-type') ?? '').startsWith('multipart/form-data');
    if (declared > (isMultipart ? MULTIPART_MAX_BYTES : UPLOAD_CHUNK_BYTES)) {
      return fail(
        `Send files larger than ${UPLOAD_CHUNK_BYTES / (1024 * 1024)} MB in chunks (filename, type, total, offset, uploadId query parameters with a raw body).`,
        413
      );
    }

    let filename: string;
    let mimeType: string;
    let folder: string;
    let altText: string;
    let uploadId: string | null = null;
    let offset = 0;
    let totalBytes: number;
    let chunk: Uint8Array;

    if (isMultipart) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) return fail('Multipart field "file" is required.', 400);
      filename = file.name || 'upload';
      mimeType = file.type;
      folder = String(formData.get('folder') || 'General');
      altText = String(formData.get('altText') || '');
      chunk = new Uint8Array(await file.arrayBuffer());
      totalBytes = chunk.byteLength;
    } else {
      const q = req.nextUrl.searchParams;
      filename = q.get('filename') || 'upload';
      mimeType = q.get('type') || '';
      folder = q.get('folder') || 'General';
      altText = q.get('altText') || '';
      uploadId = q.get('uploadId');
      offset = Number(q.get('offset') ?? 0);
      totalBytes = Number(q.get('total'));
      chunk = new Uint8Array(await req.arrayBuffer());
    }

    const db = await getDb();
    // The reply to the last chunk can get lost. Sending it again returns the file that is already there.
    const finished = uploadId ? await findAsset(db, guard.ctx, uploadId) : null;
    if (finished) return ok({ asset: finished }, 200);

    const workspaceId = guard.ctx.workspace.id;
    const reserved = await reserveUpload(db, { workspaceId, uploadId, totalBytes });
    const result = await appendUploadChunk({
      workspaceId,
      uploadId,
      newUploadId: reserved.uploadId,
      filename,
      mimeType,
      offset,
      totalBytes,
      chunk,
    }).catch(async (err) => {
      // Refused at the start, for example for its type, so it must not count against the limit.
      if (reserved.isNew && !uploadId) await releaseUpload(db, workspaceId, reserved.uploadId);
      throw err;
    });
    const { stored } = result;
    if (!stored) return ok({ uploadId: result.uploadId, receivedBytes: result.receivedBytes }, 202);

    folder = folder.slice(0, 60);
    altText = altText.slice(0, 300);
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO media_assets (
           id, workspace_id, uploaded_by, filename, mime_type, kind, bytes,
           storage_driver, storage_key, public_url, folder, alt_text
         ) VALUES ($1, $2, (SELECT id FROM users WHERE id = $3), $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (id) DO NOTHING`,
        [
          stored.id,
          guard.ctx.workspace.id,
          guard.ctx.user.id,
          stored.filename,
          stored.mimeType,
          stored.kind,
          stored.bytes,
          stored.storageDriver,
          stored.storageKey,
          stored.publicUrl,
          folder,
          altText,
        ]
      );
      // The file now counts itself, so its reservation ends in the same step.
      await releaseUpload(tx, workspaceId, stored.id);
    });

    discardUpload(guard.ctx.workspace.id, stored.id);

    return ok(
      {
        asset: await presentAsset(guard.ctx, {
          id: stored.id,
          filename: stored.filename,
          mime_type: stored.mimeType,
          kind: stored.kind,
          bytes: stored.bytes,
          storage_driver: stored.storageDriver,
          storage_key: stored.storageKey,
          public_url: stored.publicUrl,
          folder,
          alt_text: altText,
        }),
      },
      201
    );
  } catch (err) {
    if (err instanceof MediaInputError) return fail(err.message, err.status);
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    // Gives up an unfinished upload, so its space is free at once.
    const uploadId = req.nextUrl.searchParams.get('uploadId');
    if (uploadId) {
      discardUpload(guard.ctx.workspace.id, uploadId);
      await releaseUpload(await getDb(), guard.ctx.workspace.id, uploadId);
      return ok({ deleted: true, uploadId });
    }
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return fail('Query parameter "id" is required.', 400);
    const db = await getDb();
    const removed = await db.query<{ storage_driver: string; storage_key: string }>(
      'DELETE FROM media_assets WHERE id = $1 AND workspace_id = $2 RETURNING storage_driver, storage_key',
      [id, guard.ctx.workspace.id]
    );
    for (const row of removed.rows) await deleteStoredMedia(row.storage_driver, row.storage_key);
    return ok({ deleted: true, id });
  } catch (err) {
    if (err instanceof MediaInputError) return fail(err.message, err.status);
    return handleRouteError(err);
  }
}
