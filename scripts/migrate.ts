import 'dotenv/config';
import { createDbClient, runMigrations } from '../src/server/db';

async function main() {
  const db = await createDbClient();
  const applied = await runMigrations(db);
  console.log(
    applied.length > 0
      ? `[migrate] applied ${applied.length} migration(s): ${applied.join(', ')}`
      : '[migrate] schema is already up to date'
  );
  await db.close();
}

main().catch((err) => {
  console.error('[migrate] failed:', err);
  process.exit(1);
});
