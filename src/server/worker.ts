import 'dotenv/config';
import os from 'node:os';
import { createDbClient, runMigrations } from './db';
import { renewExpiringLogins } from './channel-token';
import { refreshStalePostStats } from './post-stats';
import { processDueVariants } from './scheduler';

const WORKER_ID = `worker-${os.hostname()}-${process.pid}`;
const POLL_MS = Number(process.env.WORKER_POLL_MS || 5000);

async function main() {
  const db = await createDbClient();
  await runMigrations(db);
  console.log(`[ownvero-worker] started (${WORKER_ID}), polling every ${POLL_MS}ms`);

  let totalProcessed = 0;
  let running = true;

  const stop = () => {
    running = false;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (running) {
    let lastError: string | null = null;
    try {
      const stats = await processDueVariants(db, { batchSize: 15 });
      totalProcessed += stats.claimed;
      await renewExpiringLogins(db);
      void refreshStalePostStats(db);
      if (stats.claimed > 0) {
        console.log(
          `[ownvero-worker] processed=${stats.claimed} published=${stats.published} retried=${stats.retried} failed=${stats.failed}`
        );
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.error('[ownvero-worker] tick error:', lastError);
    }

    await db
      .query(
        `INSERT INTO worker_heartbeats (worker_id, last_seen_at, processed_count, last_error)
         VALUES ($1, NOW(), $2, $3)
         ON CONFLICT (worker_id) DO UPDATE
         SET last_seen_at = NOW(), processed_count = $2, last_error = $3`,
        [WORKER_ID, totalProcessed, lastError]
      )
      .catch(() => {});

    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  await db.close();
  console.log('[ownvero-worker] stopped cleanly');
}

main().catch((err) => {
  console.error('[ownvero-worker] fatal:', err);
  process.exit(1);
});
