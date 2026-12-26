/**
 * Runs every browser test against the production build. The specs need four differently configured
 * servers (demo, demo with email, a real sign-up instance, and staging), each on its own empty database.
 *
 *   npm run build && npm run test:e2e:all
 *
 * PLAYWRIGHT_CHROMIUM_PATH points at an installed Chromium when Playwright's own copy is missing.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAIL_PORT = '3109';
const SETUP_CODE = 'browser-test-setup-code';
const root = process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-e2e-'));
const servers = [];

function serve(name, port, env) {
  const log = fs.openSync(path.join(work, `${name}.log`), 'w');
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: root,
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      APP_ORIGIN: url,
      MASTER_KEY: '11'.repeat(32),
      DATABASE_URL: `pglite://${path.join(work, name)}`,
      ENABLE_IN_PROCESS_WORKER: 'false',
      RESEND_API_KEY: '',
      EMAIL_FROM: '',
      ...env,
    },
  });
  servers.push(child);
  return { name, url };
}

async function ready({ name, url }) {
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${url}/api/v1/health`).catch(() => null);
    if (res?.ok) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${name} did not start:\n${fs.readFileSync(path.join(work, `${name}.log`), 'utf8').slice(-2000)}`);
}

function playwright(args, env) {
  return new Promise((resolve) => {
    spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--trace', 'off', ...args], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    }).on('exit', (code) => resolve(code ?? 1));
  });
}

let failed = 1;
try {
  const demo = serve('demo', 3105, { DEMO_MODE: 'true' });
  // The front page shows a Connect link for platforms whose keys are set. Nothing is ever sent to Google.
  const front = serve('front', 3106, { DEMO_MODE: 'false', SETUP_CODE, YOUTUBE_CLIENT_ID: 'test', YOUTUBE_CLIENT_SECRET: 'test' });
  const mail = serve('mail', 3107, {
    DEMO_MODE: 'true',
    EMAIL_API_URL: `http://127.0.0.1:${MAIL_PORT}`,
    RESEND_API_KEY: 'test',
    EMAIL_FROM: 'Test <test@example.test>',
  });
  const staging = serve('staging', 3108, {
    DEMO_MODE: 'false',
    SETUP_CODE,
    APP_ENVIRONMENT: 'staging',
    SIGNUP_MODE: 'invite',
    LIVE_PLATFORMS: 'off',
    ALLOW_SANDBOX_CHANNELS: 'true',
    WORKSPACE_STORAGE_QUOTA_MB: '5',
    ENABLE_IN_PROCESS_WORKER: 'true',
  });
  await Promise.all([demo, front, mail, staging].map(ready));
  // One worker per server: the specs in a run share that server's demo workspace.
  const extra = process.argv.slice(2);
  const main = await playwright(['--workers=1', ...extra], { TEST_URL: demo.url, FRONT_URL: front.url, STAGING_URL: staging.url, SETUP_CODE, MAIL_PORT: '' });
  const email = extra.length
    ? 0
    : await playwright(['--workers=1', 'e2e/accounts.spec.ts', '-g', 'confirmed by email'], { TEST_URL: mail.url, MAIL_PORT });
  failed = main || email;
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
} finally {
  for (const child of servers) child.kill('SIGTERM');
  if (!failed) fs.rmSync(work, { recursive: true, force: true });
  else console.error(`Server logs: ${work}`);
}
process.exit(failed);
