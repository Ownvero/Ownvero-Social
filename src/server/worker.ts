import 'dotenv/config';
import http from 'node:http';
import os from 'node:os';
import { createDbClient, runMigrations, type DbClient } from './db';
import { describeWorker } from './health';
import { pollInterval, startWorkerLoop, workerConcurrency } from './worker-loop';

async function main() {
  if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL?.trim() ?? '')) {
    // The embedded database allows one process. A second one opening the same files corrupts them.
    throw new Error(
      'A separate worker needs a PostgreSQL DATABASE_URL. With the embedded database, set ENABLE_IN_PROCESS_WORKER=true on the web server instead.'
    );
  }

  const db = await createDbClient();
  let migrated: Promise<unknown> | null = null;
  const getDb = async (): Promise<DbClient> => {
    migrated ??= runMigrations(db).catch((err) => {
      migrated = null;
      throw err;
    });
    await migrated;
    return db;
  };

  const pollMs = pollInterval(5000);
  const concurrency = workerConcurrency();
  const worker = startWorkerLoop({ workerId: `worker-${os.hostname()}-${process.pid}`, getDb, pollMs, concurrency });
  console.log(`[ownvero-worker] started (${worker.status.workerId}), polling every ${pollMs}ms, ${concurrency} channels at once`);

  const healthPort = Number(process.env.WORKER_HEALTH_PORT || 0);
  const server = healthPort
    ? http
        .createServer((_req, res) => {
          const report = describeWorker(worker.status);
          res.writeHead(report.healthy ? 200 : 503, { 'Content-Type': 'application/json' }).end(JSON.stringify(report));
        })
        .listen(healthPort)
    : null;

  const stop = () => {
    console.log('[ownvero-worker] stopping after the current posts');
    void worker.stop().then(async () => {
      server?.close();
      await db.close();
      console.log('[ownvero-worker] stopped cleanly');
      process.exit(0);
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch((err) => {
  console.error('[ownvero-worker] fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
