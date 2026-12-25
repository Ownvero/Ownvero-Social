import { renewExpiringLogins } from './channel-token';
import type { DbClient } from './db';
import { refreshStalePostStats } from './post-stats';
import { processDueVariants } from './scheduler';

/** Well under HEARTBEAT_STALE_MS in health.ts, so one missed write is not an alarm. */
const HEARTBEAT_MS = 15_000;

export interface WorkerStatus {
  workerId: string;
  startedAt: number;
  /** When the loop last finished looking for due posts. A long upload legitimately holds this back. */
  lastTickAt: number | null;
  /** When the database last accepted a heartbeat. */
  lastHeartbeatAt: number | null;
  activeJobs: number;
  processed: number;
  lastError: string | null;
}

/**
 * The publishing loop, shared by the separate worker process and the one inside the web server.
 * It survives a database that is down, including at startup.
 */
export function startWorkerLoop(options: {
  workerId: string;
  getDb: () => Promise<DbClient>;
  pollMs: number;
  concurrency: number;
}): { status: WorkerStatus; stop: () => Promise<void> } {
  const status: WorkerStatus = {
    workerId: options.workerId,
    startedAt: Date.now(),
    lastTickAt: null,
    lastHeartbeatAt: null,
    activeJobs: 0,
    processed: 0,
    lastError: null,
  };
  let lastErrorAt: number | null = null;
  let stopping = false;
  let wake = () => {};

  const report = (err: unknown) => {
    status.lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    lastErrorAt = Date.now();
    console.error(`[${options.workerId}] tick error:`, status.lastError);
  };

  // On its own timer: a video that takes ten minutes to upload must not look like a dead worker.
  const beat = async () => {
    try {
      const db = await options.getDb();
      const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
      await db.query(
        `INSERT INTO worker_heartbeats
           (worker_id, last_seen_at, processed_count, last_error, last_error_at, started_at, last_tick_at, active_jobs)
         VALUES ($1, NOW(), $2, $3, $4::timestamptz, $5::timestamptz, $6::timestamptz, $7)
         ON CONFLICT (worker_id) DO UPDATE
         SET last_seen_at = NOW(), processed_count = $2, last_error = $3, last_error_at = $4::timestamptz,
             started_at = $5::timestamptz, last_tick_at = $6::timestamptz, active_jobs = $7`,
        [status.workerId, status.processed, status.lastError, iso(lastErrorAt), iso(status.startedAt), iso(status.lastTickAt), status.activeJobs]
      );
      status.lastHeartbeatAt = Date.now();
    } catch (err) {
      console.error(`[${options.workerId}] heartbeat failed:`, err instanceof Error ? err.message : err);
    }
  };
  const heartbeat = setInterval(() => void beat(), HEARTBEAT_MS);
  heartbeat.unref?.();

  const loop = (async () => {
    // Every restart gets a new name, so old rows would otherwise pile up.
    await options
      .getDb()
      .then((db) => db.query(`DELETE FROM worker_heartbeats WHERE last_seen_at < NOW() - interval '7 days'`))
      .catch(() => {});
    while (!stopping) {
      try {
        const db = await options.getDb();
        const stats = await processDueVariants(db, {
          batchSize: 15,
          concurrency: options.concurrency,
          shouldStop: () => stopping,
          onActiveChange: (change) => {
            status.activeJobs += change;
          },
        });
        status.processed += stats.claimed;
        if (stats.claimed > 0) {
          console.log(
            `[${options.workerId}] processed=${stats.claimed} published=${stats.published} retried=${stats.retried} failed=${stats.failed}`
          );
        }
        await renewExpiringLogins(db);
        void refreshStalePostStats(db);
        status.lastError = null;
        lastErrorAt = null;
      } catch (err) {
        report(err);
      }
      status.lastTickAt = Date.now();
      if (status.lastHeartbeatAt === null) await beat();
      if (stopping) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, options.pollMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    clearInterval(heartbeat);
    // Gone on purpose, so the health check must not count it for another 90 seconds.
    await options
      .getDb()
      .then((db) => db.query('DELETE FROM worker_heartbeats WHERE worker_id = $1', [status.workerId]))
      .catch(() => {});
  })();

  return {
    status,
    /** Finishes what is being sent, and starts nothing new. */
    stop() {
      stopping = true;
      wake();
      return loop;
    },
  };
}

export function workerConcurrency(): number {
  const n = Math.floor(Number(process.env.WORKER_CONCURRENCY || 2));
  return Number.isFinite(n) ? Math.min(8, Math.max(1, n)) : 2;
}

export function pollInterval(fallback: number): number {
  const n = Number(process.env.WORKER_POLL_MS || fallback);
  return Number.isFinite(n) ? Math.max(1000, n) : fallback;
}
