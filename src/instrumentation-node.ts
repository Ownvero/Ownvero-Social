import os from 'node:os';
import { getDb } from './server/db';
import { reportConfigProblems } from './server/preflight';
import { pollInterval, startWorkerLoop, workerConcurrency } from './server/worker-loop';

reportConfigProblems();

const g = globalThis as unknown as { __ownveroInlineWorkerStarted?: boolean };
if (process.env.ENABLE_IN_PROCESS_WORKER === 'true' && !g.__ownveroInlineWorkerStarted) {
  g.__ownveroInlineWorkerStarted = true;
  // Lets the web server answer its first health check before background work starts.
  setTimeout(() => {
    startWorkerLoop({
      workerId: `inline-worker-${os.hostname()}-${process.pid}`,
      getDb,
      pollMs: Math.max(5000, pollInterval(15_000)),
      concurrency: workerConcurrency(),
    });
  }, 4000).unref?.();
}
