import { getDb } from '@/server/db';
import { workerHealth } from '@/server/health';
import { fail, ok } from '@/server/http';

export const dynamic = 'force-dynamic';

/** 200 while scheduled posts are going out, otherwise 503. Meant for an uptime monitor, not a load balancer. */
export async function GET() {
  try {
    const health = await workerHealth(await getDb());
    return ok(health, health.healthy ? 200 : 503);
  } catch (err) {
    console.error('[health] worker:', err instanceof Error ? err.message : err);
    return fail('The database cannot be reached.', 503);
  }
}
