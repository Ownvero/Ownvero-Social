import { getAppOrigin, isDemoMode } from './db';
import { isEmailEnabled } from './email';

/** Settings that look fine at startup but break something for people later. */
export function findConfigProblems(env: Record<string, string | undefined> = process.env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  const key = env.MASTER_KEY?.trim() ?? '';
  if (isDemoMode()) {
    problems.push('DEMO_MODE is on: every visitor is signed in as the owner. Set DEMO_MODE=false for a real server.');
  } else if (!key) {
    problems.push('MASTER_KEY is missing: no channel can be connected. Generate one with "openssl rand -hex 32" and keep a copy.');
  }
  if (key && key.length < 32) problems.push('MASTER_KEY is too short to protect saved logins. Generate one with "openssl rand -hex 32".');
  if (!/^https:\/\//.test(getAppOrigin())) {
    problems.push(
      `APP_ORIGIN is ${getAppOrigin()}: Instagram, Threads and Facebook need a public https address to fetch media, and most logins refuse anything else.`
    );
  }
  if (key && key === env.MASTER_KEY_PREVIOUS?.trim()) problems.push('MASTER_KEY_PREVIOUS is the same as MASTER_KEY. Remove it.');
  else if (env.MASTER_KEY_PREVIOUS?.trim()) {
    problems.push('MASTER_KEY_PREVIOUS is set: the old key still works. Run "npm run rotate-key", then remove it.');
  }
  const signup = env.SIGNUP_MODE?.trim().toLowerCase();
  if (signup && signup !== 'open' && signup !== 'invite') problems.push(`SIGNUP_MODE is "${signup}", which is not known, so accounts are by invitation only.`);
  const quota = env.WORKSPACE_STORAGE_QUOTA_MB?.trim();
  if (quota && !/^\d+$/.test(quota)) problems.push('WORKSPACE_STORAGE_QUOTA_MB is not a whole number, so uploads are refused.');
  else if (!quota && (!signup || signup === 'open')) problems.push('WORKSPACE_STORAGE_QUOTA_MB is not set: anyone who signs up can fill the storage.');
  if (['off', 'false'].includes(env.LIVE_PLATFORMS?.trim().toLowerCase() ?? '')) problems.push('LIVE_PLATFORMS is off: only practice channels work, and nothing is posted.');
  const s3 = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !env[k]?.trim());
  if (s3.length > 0 && s3.length < 3) problems.push(`Object storage is half set up (missing ${s3.join(', ')}), so files go to the local disk.`);
  if (!isEmailEnabled()) problems.push('Account emails are off: no address confirmation and no password reset.');
  return problems;
}

export function reportConfigProblems(): void {
  for (const problem of findConfigProblems()) console.warn(`[config] ${problem}`);
}
