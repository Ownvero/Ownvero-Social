import type { NextRequest } from 'next/server';
import { GET as listChannels } from '../../channels/route';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return listChannels(req);
}
