import type { NextRequest } from 'next/server';
import { GET as listMedia, POST as uploadMedia } from '../../media/route';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return listMedia(req);
}

export async function POST(req: NextRequest) {
  return uploadMedia(req);
}
