import fs from 'node:fs';
import { Readable } from 'node:stream';
import { NextResponse, type NextRequest } from 'next/server';
import { resolveLocalMediaFile } from '@/server/media';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ key: string }> }
) {
  const { key } = await context.params;
  const resolved = resolveLocalMediaFile(key);
  if (!resolved) {
    return NextResponse.json({ error: 'Media asset not found.' }, { status: 404 });
  }

  const { size } = fs.statSync(resolved.filePath);
  const headers: Record<string, string> = {
    'Content-Type': resolved.mimeType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
  };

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
