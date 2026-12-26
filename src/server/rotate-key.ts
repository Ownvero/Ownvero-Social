import { reencryptSecret } from './crypto';
import type { DbClient } from './db';

const COLUMNS = [
  ['social_channels', 'access_token_enc'],
  ['social_channels', 'refresh_token_enc'],
  ['webhooks', 'secret_enc'],
] as const;

/** All or nothing: one secret that neither key can read stops it, so the old key is never dropped too early. */
export async function rotateStoredSecrets(db: DbClient, options: { dryRun: boolean }): Promise<{ total: number; changed: number }> {
  return db.transaction(async (tx) => {
    let total = 0;
    let changed = 0;
    for (const [table, column] of COLUMNS) {
      // Locked, so a login renewed at this moment is not overwritten with its older value.
      const rows = await tx.query<{ id: string; value: string }>(
        `SELECT id, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL ORDER BY id FOR UPDATE`
      );
      for (const row of rows.rows) {
        total++;
        let next: string | null;
        try {
          next = reencryptSecret(row.value);
        } catch {
          throw new Error(`${table} ${row.id} cannot be read with MASTER_KEY or MASTER_KEY_PREVIOUS.`);
        }
        if (!next) continue;
        changed++;
        if (!options.dryRun) await tx.query(`UPDATE ${table} SET ${column} = $1 WHERE id = $2`, [next, row.id]);
      }
    }
    return { total, changed };
  });
}
