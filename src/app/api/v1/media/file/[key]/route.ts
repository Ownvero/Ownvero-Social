import fs from 'node:fs';
import { NextResponse, type NextRequest } from 'next/server';
import { resolveLocalMediaFile } from '@/server/media';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ key: string }> }
) {
  const { key } = await context.params;
  const resolved = resolveLocalMediaFile(key);
  if (!resolved) {
    return NextResponse.json({ error: 'Media asset not found.' }, { status: 404 });
  }
  const bytes = fs.readFileSync(resolved.filePath);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      'Content-Type': resolved.mimeType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
