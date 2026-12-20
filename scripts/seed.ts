import 'dotenv/config';
import { createDbClient, runMigrations } from '../src/server/db';
import { ensureDemoSeeded } from '../src/server/seed';

async function main() {
  const db = await createDbClient();
  await runMigrations(db);
  await ensureDemoSeeded(db);
  console.log('[seed] demo workspace seeded (demo@ownvero.local / OwnveroDemo123!)');
  await db.close();
}

main().catch((err) => {
  console.error('[seed] failed:', err);
  process.exit(1);
});
