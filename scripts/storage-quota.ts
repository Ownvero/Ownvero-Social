/**
 * Shows or changes how much storage each team may use.
 *
 *   npm run storage-quota                        list every team
 *   npm run storage-quota -- <workspace id> 5000     limit one team to 5000 MB
 *   npm run storage-quota -- <workspace id> default  back to WORKSPACE_STORAGE_QUOTA_MB
 */
import 'dotenv/config';
import { createDbClient } from '../src/server/db';
import { storageUsage } from '../src/server/storage-quota';

const MB = 1024 * 1024;

async function main() {
  const [id, value] = process.argv.slice(2);
  if (id && value !== 'default' && !/^\d+$/.test(value ?? '')) throw new Error('Give the limit in whole MB, or "default".');
  const db = await createDbClient();
  try {
    if (id) {
      const res = await db.query('UPDATE workspaces SET storage_quota_bytes = $1 WHERE id = $2 RETURNING id', [
        value === 'default' ? null : Number(value) * MB,
        id,
      ]);
      if (!res.rows.length) throw new Error(`There is no workspace ${id}.`);
    }
    const rows = await db.query<{ id: string; name: string }>('SELECT id, name FROM workspaces WHERE $1::text IS NULL OR id = $1 ORDER BY created_at', [id ?? null]);
    for (const ws of rows.rows) {
      const { usedBytes, quotaBytes } = await storageUsage(db, ws.id);
      console.log(`${ws.id}  ${Math.ceil(usedBytes / MB)} MB of ${quotaBytes === null ? 'no limit' : `${quotaBytes / MB} MB`}  ${ws.name}`);
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[storage-quota]', err instanceof Error ? err.message : err);
  process.exit(1);
});
