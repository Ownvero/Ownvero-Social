import fs from 'node:fs';
import path from 'node:path';
import { decryptSecret, encryptSecret } from './crypto';
import { listMigrations, type DbClient } from './db';
import { getLocalMediaDir, isObjectStorageConfigured } from './media';
import type { WorkerStatus } from './worker-loop';

/** A worker writes every 15 seconds, so this allows for several missed writes. */
export const HEARTBEAT_STALE_MS = 90_000;
/** Posts later than this mean the queue is not keeping up, whatever the workers say about themselves. */
export const QUEUE_LATE_SECONDS = 15 * 60;

export interface Check {
  ok: boolean;
  /** Safe to show to anyone: never an address, a key or a database message. */
  detail?: string;
}

async function check(label: string, fn: () => Promise<string | void> | string | void): Promise<Check> {
  try {
    const problem = await fn();
    return problem ? { ok: false, detail: problem } : { ok: true };
  } catch (err) {
    console.error(`[health] ${label}:`, err instanceof Error ? err.message : err);
    return { ok: false, detail: 'Failed. See the server log.' };
  }
}

/** Whether this server can do its job. Leaves the worker out: taking the website down would not bring it back. */
export async function readiness(getDb: () => Promise<DbClient>): Promise<{ ready: boolean; checks: Record<string, Check> }> {
  const checks = {
    database: await check('database', async () => void (await (await getDb()).query('SELECT 1'))),
    migrations: await check('migrations', async () => {
      const res = await (await getDb()).query<{ id: string; checksum: string }>('SELECT id, checksum FROM _migrations');
      const applied = new Map(res.rows.map((r) => [r.id, r.checksum]));
      const files = listMigrations();
      if (!files.length) return 'The migrations folder is missing.';
      const waiting = files.filter((f) => applied.get(f.file) !== f.checksum).length;
      if (waiting) return `${waiting} migration(s) not applied.`;
    }),
    encryptionKey: await check('encryption key', async () => {
      if (decryptSecret(encryptSecret('ready')) !== 'ready') return 'MASTER_KEY does not work.';
      // A key that differs from the one the logins were saved with breaks every channel, for example after a restore.
      const res = await (await getDb()).query<{ access_token_enc: string }>(
        `SELECT access_token_enc FROM social_channels WHERE connection_mode = 'live' ORDER BY updated_at DESC LIMIT 1`
      );
      if (!res.rows[0]) return;
      try {
        decryptSecret(res.rows[0].access_token_enc);
      } catch {
        return 'MASTER_KEY is not the key the connected channels were saved with.';
      }
    }),
    mediaStorage: await check('media storage', () => {
      if (isObjectStorageConfigured()) return;
      const probe = path.join(getLocalMediaDir(), `.ready-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.rmSync(probe, { force: true });
    }),
  };
  return { ready: Object.values(checks).every((c) => c.ok), checks };
}

export interface WorkerHealth {
  healthy: boolean;
  problem: string | null;
  /** Workers seen in the last 90 seconds. */
  liveWorkers: number;
  heartbeatAgeSeconds: number | null;
  queue: { due: number; oldestDueSeconds: number; publishing: number; stuck: number };
}

/** Whether posts are going out, measured from the database, so it works from any process. */
export async function workerHealth(db: DbClient): Promise<WorkerHealth> {
  const beats = await db.query<{ live: string; age: string | null }>(
    `SELECT COUNT(*) FILTER (WHERE last_seen_at > NOW() - $1 * interval '1 millisecond')::text AS live,
            EXTRACT(EPOCH FROM NOW() - MAX(last_seen_at))::text AS age
     FROM worker_heartbeats`,
    [HEARTBEAT_STALE_MS]
  );
  const queue = await db.query<{ due: string; oldest: string | null; publishing: string; stuck: string }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'QUEUED' AND at <= NOW())::text AS due,
            EXTRACT(EPOCH FROM NOW() - MIN(at) FILTER (WHERE status = 'QUEUED' AND at <= NOW()))::text AS oldest,
            COUNT(*) FILTER (WHERE status = 'PUBLISHING')::text AS publishing,
            COUNT(*) FILTER (WHERE status = 'PUBLISHING' AND lease_until < NOW() - interval '1 minute')::text AS stuck
     FROM (SELECT status, lease_until, COALESCE(next_attempt_at, scheduled_at, created_at) AS at
           FROM post_variants WHERE status IN ('QUEUED', 'PUBLISHING')) q`
  );
  const b = beats.rows[0]!;
  const q = queue.rows[0]!;
  const liveWorkers = Number(b.live);
  const oldestDueSeconds = Math.max(0, Math.round(Number(q.oldest ?? 0)));
  const stuck = Number(q.stuck);
  const problem = !liveWorkers
    ? 'No worker is running, so scheduled posts are not going out.'
    : stuck
      ? 'A post was left unfinished by a worker that stopped.'
      : oldestDueSeconds > QUEUE_LATE_SECONDS
        ? 'Posts are going out late.'
        : null;
  return {
    healthy: !problem,
    problem,
    liveWorkers,
    heartbeatAgeSeconds: b.age === null ? null : Math.max(0, Math.round(Number(b.age))),
    queue: { due: Number(q.due), oldestDueSeconds, publishing: Number(q.publishing), stuck },
  };
}

/** One worker about itself, for its container's health check. */
export function describeWorker(status: WorkerStatus, now = Date.now()) {
  const age = (at: number | null) => (at === null ? null : Math.round((now - at) / 1000));
  const connected = now - (status.lastHeartbeatAt ?? status.startedAt) < HEARTBEAT_STALE_MS;
  // Uploads renew their own lease, so only an idle loop that stopped looking is stuck.
  const looping = status.activeJobs > 0 || now - (status.lastTickAt ?? status.startedAt) < HEARTBEAT_STALE_MS;
  return {
    healthy: connected && looping,
    workerId: status.workerId,
    uptimeSeconds: age(status.startedAt),
    heartbeatAgeSeconds: age(status.lastHeartbeatAt),
    lastTickAgeSeconds: age(status.lastTickAt),
    activeJobs: status.activeJobs,
    processed: status.processed,
    lastError: status.lastError,
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
  };
}
