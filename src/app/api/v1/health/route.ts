import { getDb, isDemoMode } from '@/server/db';
import { HEARTBEAT_STALE_MS } from '@/server/health';
import { ok, fail } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = await getDb();
    await db.query('SELECT 1 AS ok');
    const hb = await db.query<{ worker_id: string; last_seen_at: string; processed_count: number }>(
      `SELECT worker_id, last_seen_at, processed_count
       FROM worker_heartbeats
       ORDER BY last_seen_at DESC
       LIMIT 1`
    );
    const worker = hb.rows[0] ?? null;
    const workerFresh = worker
      ? Date.now() - new Date(worker.last_seen_at).getTime() < HEARTBEAT_STALE_MS
      : false;

    return ok({
      status: 'ok',
      db: db.kind,
      demoMode: isDemoMode(),
      worker: workerFresh,
      lastWorkerHeartbeat: worker?.last_seen_at ?? null,
      processedJobs: worker?.processed_count ?? 0,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[health]', err instanceof Error ? err.message : err);
    return fail('The database cannot be reached.', 503);
  }
}
