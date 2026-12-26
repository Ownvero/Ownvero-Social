/**
 * Saves every stored login and webhook secret again under a new MASTER_KEY.
 *
 *   MASTER_KEY=<new> MASTER_KEY_PREVIOUS=<old> npm run rotate-key [-- --check]
 *
 * Set both on the web server and the worker first, so they can read either. Running it twice is harmless.
 */
import 'dotenv/config';
import { createDbClient } from '../src/server/db';
import { rotateStoredSecrets } from '../src/server/rotate-key';

async function main() {
  const db = await createDbClient();
  const check = process.argv.includes('--check');
  const { total, changed } = await rotateStoredSecrets(db, { dryRun: check });
  await db.close();
  if (check) console.log(`[rotate-key] ${changed} of ${total} saved secrets still use the previous key.`);
  else console.log(`[rotate-key] ${changed} of ${total} saved secrets moved to the current key. MASTER_KEY_PREVIOUS can be removed now.`);
}

main().catch((err) => {
  console.error('[rotate-key] nothing was changed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
