import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly kind: 'pg' | 'pglite';
}

class PgPoolClient implements DbClient {
  readonly kind = 'pg' as const;
  constructor(private readonly pool: Pool) {}

  async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
    const res = await this.pool.query(sql, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    // The pool only listens while a connection is idle. One that drops in here would end the process.
    let dropped: Error | undefined;
    const onError = (err: Error) => {
      dropped = err;
      console.error('[db] connection dropped during a transaction:', err.message);
    };
    client.on('error', onError);
    try {
      await client.query('BEGIN');
      const tx: DbClient = {
        kind: 'pg',
        query: async <R = Record<string, unknown>>(sql: string, params?: unknown[]) => {
          const res = await client.query(sql, params);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
        transaction: async <R>(nested: (inner: DbClient) => Promise<R>) => nested(tx),
        close: async () => {},
      };
      const out = await fn(tx);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch((e: Error) => (dropped ??= e));
      throw err;
    } finally {
      client.off('error', onError);
      client.release(dropped);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PGliteDbClient implements DbClient {
  readonly kind = 'pglite' as const;
  private lock: Promise<void> = Promise.resolve();

  constructor(private readonly db: PGlite) {}

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn);
    this.lock = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
    return this.serialize(async () => {
      const res = await this.db.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    });
  }

  async exec(sql: string): Promise<void> {
    await this.serialize(async () => {
      await this.db.exec(sql);
    });
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      await this.db.exec('BEGIN');
      const tx: DbClient = {
        kind: 'pglite',
        query: async <R = Record<string, unknown>>(sql: string, params?: unknown[]) => {
          const res = await this.db.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await this.db.exec(sql);
        },
        transaction: async <R>(nested: (inner: DbClient) => Promise<R>) => nested(tx),
        close: async () => {},
      };
      try {
        const out = await fn(tx);
        await this.db.exec('COMMIT');
        return out;
      } catch (err) {
        await this.db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

const globalForDb = globalThis as unknown as {
  __ownveroDbPromise?: Promise<DbClient>;
};

export function getAppOrigin(): string {
  return (
    process.env.APP_ORIGIN?.trim() ||
    process.env.RENDER_EXTERNAL_URL?.trim() ||
    'http://localhost:3000'
  ).replace(/\/+$/, '');
}

export function isDemoMode(): boolean {
  if (process.env.DEMO_MODE === 'false') return false;
  if (process.env.DEMO_MODE === 'true') return true;
  return process.env.NODE_ENV !== 'production';
}

export async function createDbClient(databaseUrl?: string): Promise<DbClient> {
  const url = (databaseUrl ?? process.env.DATABASE_URL ?? 'pglite://.data/pglite').trim();

  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    const pool = new Pool({ connectionString: url, max: 12 });
    // Hosted databases drop idle connections. Without a listener that error kills the whole process.
    pool.on('error', (err) => console.error('[db] idle connection dropped:', err.message));
    return new PgPoolClient(pool);
  }

  if (url === 'pglite://memory' || url === ':memory:') {
    const pg = new PGlite();
    await pg.waitReady;
    return new PGliteDbClient(pg);
  }

  const rawDir = url.startsWith('pglite://') ? url.slice('pglite://'.length) : '.data/pglite';
  const resolvedDir = path.isAbsolute(rawDir)
    ? rawDir
    : path.resolve(/*turbopackIgnore: true*/ process.cwd(), rawDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  const pg = new PGlite(resolvedDir);
  await pg.waitReady;
  return new PGliteDbClient(pg);
}

const MIGRATION_LOCK = 727_000;

export function listMigrations(): Array<{ file: string; sql: string; checksum: string }> {
  const dir = path.resolve(process.cwd(), 'migrations');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      return { file, sql, checksum: crypto.createHash('sha256').update(sql).digest('hex') };
    });
}

export async function runMigrations(db: DbClient): Promise<string[]> {
  const files = listMigrations();
  if (!files.length) return [];

  // Web, worker and the migrate step can all start at once, so they take turns. Each file and its record
  // are saved together: a crash halfway leaves nothing half applied.
  const inTurn = <T>(fn: (tx: DbClient) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
      return fn(tx);
    });

  await inTurn((tx) =>
    tx.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `)
  );

  const newlyApplied: string[] = [];
  for (const { file, sql, checksum } of files) {
    const applied = await inTurn(async (tx) => {
      const existing = (await tx.query<{ checksum: string }>('SELECT checksum FROM _migrations WHERE id = $1', [file])).rows[0];
      if (existing) {
        if (existing.checksum !== checksum) {
          throw new Error(`Migration checksum mismatch for ${file}. Do not edit applied migrations.`);
        }
        return false;
      }
      await tx.exec(sql);
      await tx.query('INSERT INTO _migrations (id, checksum) VALUES ($1, $2)', [file, checksum]);
      return true;
    });
    if (applied) newlyApplied.push(file);
  }
  return newlyApplied;
}

export async function getDb(): Promise<DbClient> {
  if (!globalForDb.__ownveroDbPromise) {
    globalForDb.__ownveroDbPromise = (async () => {
      const db = await createDbClient();
      try {
        await runMigrations(db);
        if (isDemoMode()) {
          const { ensureDemoSeeded } = await import('./seed');
          await ensureDemoSeeded(db);
        }
      } catch (err) {
        await db.close().catch(() => {});
        throw err;
      }
      return db;
    })();
    // Remembering a failure would keep the app broken after the database comes back.
    globalForDb.__ownveroDbPromise.catch(() => {
      globalForDb.__ownveroDbPromise = undefined;
    });
  }
  return globalForDb.__ownveroDbPromise;
}

export function resetDbSingleton(): void {
  globalForDb.__ownveroDbPromise = undefined;
}
