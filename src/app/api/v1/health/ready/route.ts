import { getDb } from '@/server/db';
import { readiness } from '@/server/health';
import { ok } from '@/server/http';

export const dynamic = 'force-dynamic';

/** 200 when this server can do its job, otherwise 503 with the check that failed. */
export async function GET() {
  const result = await readiness(getDb);
  return ok(result, result.ready ? 200 : 503);
}
