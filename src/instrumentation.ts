export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.ENABLE_IN_PROCESS_WORKER !== 'true') return;

  const g = globalThis as unknown as { __ownveroInlineWorkerStarted?: boolean };
  if (g.__ownveroInlineWorkerStarted) return;
  g.__ownveroInlineWorkerStarted = true;

  const pollMs = Math.max(5000, Number(process.env.WORKER_POLL_MS || 15000));
  const workerId = `inline-worker-${process.pid}`;
  let totalProcessed = 0;
  let busy = false;

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const { getDb } = await import('./server/db');
      const { processDueVariants } = await import('./server/scheduler');
      const { renewExpiringLogins } = await import('./server/channel-token');
      const { refreshStalePostStats } = await import('./server/post-stats');
      const db = await getDb();
      const stats = await processDueVariants(db, { batchSize: 10 });
      totalProcessed += stats.claimed;
      await renewExpiringLogins(db);
      void refreshStalePostStats(db);
      await db.query(
        `INSERT INTO worker_heartbeats (worker_id, last_seen_at, processed_count, last_error)
         VALUES ($1, NOW(), $2, NULL)
         ON CONFLICT (worker_id) DO UPDATE
         SET last_seen_at = NOW(), processed_count = $2, last_error = NULL`,
        [workerId, totalProcessed]
      );
    } catch (err) {
      console.error('[ownvero-inline-worker] tick error:', err instanceof Error ? err.message : err);
    } finally {
      busy = false;
    }
  };

  setTimeout(() => {
    void tick();
    const handle = setInterval(() => {
      void tick();
    }, pollMs);
    handle.unref?.();
  }, 4000).unref?.();
}
