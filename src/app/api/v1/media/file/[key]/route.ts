import fs from 'node:fs';
import { Readable } from 'node:stream';
import { NextResponse, type NextRequest } from 'next/server';
import { resolveAuthFromRequest } from '@/server/auth';
import { getDb } from '@/server/db';
import { isValidMediaLink, presignObject, resolveLocalMediaFile } from '@/server/media';

export const dynamic = 'force-dynamic';

const OBJECT_LINK_SECONDS = 5 * 60;
const notFound = () => NextResponse.json({ error: 'Media asset not found.' }, { status: 404 });

/** Where the file is, if this person is in the team it belongs to. */
async function findForMember(req: NextRequest, name: string): Promise<{ driver: string; storageKey: string } | null> {
  const ctx = await resolveAuthFromRequest(req);
  if (!ctx) return null;
  const db = await getDb();
  const res = await db.query<{ storage_driver: string; storage_key: string }>(
    `SELECT storage_driver, storage_key FROM media_assets
     WHERE workspace_id = ANY($3::text[]) AND ((storage_driver = 'local' AND storage_key = $1) OR (storage_driver = 's3' AND id = $2))`,
    [name, name.replace(/\.[a-z0-9]+$/, ''), ctx.workspaces.map((w) => w.id)]
  );
  const row = res.rows[0];
  return row ? { driver: row.storage_driver, storageKey: row.storage_key } : null;
}

/** Opens for people in the team, and for anyone with a signed link that has not expired. */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ key: string }> }
) {
  const { key } = await context.params;
  if (!isValidMediaLink(key, req.nextUrl.searchParams)) {
    if (req.nextUrl.searchParams.has('signature')) {
      return NextResponse.json({ error: 'This media link has expired or is not valid.' }, { status: 403 });
    }
    // The same answer for "no such file" and "not yours", so file names cannot be tested.
    const found = await findForMember(req, key);
    if (!found) return notFound();
    if (found.driver === 's3') {
      return NextResponse.redirect(await presignObject(found.storageKey, OBJECT_LINK_SECONDS), {
        status: 302,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
  }
  const resolved = resolveLocalMediaFile(key);
  if (!resolved) return notFound();

  const { size } = fs.statSync(resolved.filePath);
  // A file never changes under the same name.
  const etag = `"${key}"`;
  const headers: Record<string, string> = {
    'Content-Type': resolved.mimeType,
    // Kept by the browser but asked about each time, so signing out or an expired link ends access. Never by a CDN.
    'Cache-Control': 'private, no-cache',
    ETag: etag,
    'Accept-Ranges': 'bytes',
  };
  if (req.headers.get('if-none-match') === etag) return new NextResponse(null, { status: 304, headers });

  let start = 0;
  let end = size - 1;
  let status = 200;
  // Safari refuses to play video without Range support; malformed ranges fall back to the full file.
  const range = req.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end || start >= size) {
      return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);

  if (req.method === 'HEAD') return new NextResponse(null, { status, headers });
  const stream = fs.createReadStream(resolved.filePath, { start, end });
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, { status, headers });
}
