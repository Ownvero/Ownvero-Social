import type { NextRequest } from 'next/server';
import { GET as listPosts, POST as createPost } from '../../posts/route';

export const dynamic = 'force-dynamic';

/**
 * Postiz-compatible Public REST API entrypoint:
 * Authenticate with `Authorization: Bearer ovp_live_...` or `X-API-Key: ovp_live_...`.
 */
export async function GET(req: NextRequest) {
  return listPosts(req);
}

export async function POST(req: NextRequest) {
  return createPost(req);
}
