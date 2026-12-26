// Loaded into a real worker process in place of the X website. FAKE_X_LOG gets one line per created post.
import fs from 'node:fs';

globalThis.fetch = async (url) => {
  if (!String(url).endsWith('/2/tweets')) throw new Error(`unexpected request to ${url}`);
  fs.appendFileSync(process.env.FAKE_X_LOG, 'post\n');
  // The post is live now; the reply takes this long.
  await new Promise((r) => setTimeout(r, Number(process.env.FAKE_X_DELAY_MS ?? 0)));
  return Response.json({ data: { id: '42' } });
};
