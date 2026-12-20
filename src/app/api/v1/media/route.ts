import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { storeMediaBuffer } from '@/server/media';
import { fail, handleRouteError, ok, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const folder = req.nextUrl.searchParams.get('folder');

    const res = await db.query(
      `SELECT id, filename, mime_type, kind, bytes, width, height, duration_seconds,
              storage_driver, public_url, folder, tags, alt_text, created_at
       FROM media_assets
       WHERE workspace_id = $1 AND ($2::text IS NULL OR folder = $2)
       ORDER BY created_at DESC`,
      [guard.ctx.workspace.id, folder || null]
    );

    return ok({ assets: res.rows });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return fail('Multipart field "file" is required.', 400);
    }

    const folder = String(formData.get('folder') || 'General').slice(0, 60);
    const altText = String(formData.get('altText') || '').slice(0, 300);
    const buffer = Buffer.from(await file.arrayBuffer());

    const stored = await storeMediaBuffer({
      workspaceId: guard.ctx.workspace.id,
      filename: file.name || 'upload',
      mimeType: file.type || 'application/octet-stream',
      buffer,
    });

    await db.query(
      `INSERT INTO media_assets (
         id, workspace_id, uploaded_by, filename, mime_type, kind, bytes,
         storage_driver, storage_key, public_url, folder, alt_text
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        stored.id,
        guard.ctx.workspace.id,
        guard.ctx.user.id,
        stored.filename,
        file.type,
        stored.kind,
        stored.bytes,
        stored.storageDriver,
        stored.storageKey,
        stored.publicUrl,
        folder,
        altText,
      ]
    );

    return ok(
      {
        asset: {
          id: stored.id,
          filename: stored.filename,
          mime_type: file.type,
          kind: stored.kind,
          bytes: stored.bytes,
          public_url: stored.publicUrl,
          folder,
          alt_text: altText,
        },
      },
      201
    );
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return fail('Query parameter "id" is required.', 400);
    const db = await getDb();
    await db.query('DELETE FROM media_assets WHERE id = $1 AND workspace_id = $2', [
      id,
      guard.ctx.workspace.id,
    ]);
    return ok({ deleted: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
