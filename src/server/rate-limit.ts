import type { NextRequest } from 'next/server';
import type { DbClient } from './db';
import { hashToken } from './crypto';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

export const LIMITS = {
  /** One visitor guessing at one account. */
  loginPair: { max: 10, seconds: 15 * MINUTE },
  /** One visitor trying many accounts. */
  loginIp: { max: 50, seconds: 15 * MINUTE },
  /** Many visitors guessing at one account. High, so a stranger cannot easily lock someone out. */
  loginAccount: { max: 100, seconds: HOUR },
  registerIp: { max: 10, seconds: HOUR },
  passwordIp: { max: 20, seconds: HOUR },
  /** Emails sent to one address, per kind. */
  emailAddress: { max: 4, seconds: HOUR },
  invitesPerUser: { max: 30, seconds: 24 * HOUR },
} as const;

/** Values are hashed so the table never holds readable emails or addresses. */
export function limitKey(name: keyof typeof LIMITS, ...parts: string[]): string {
  return [name, ...parts.map((p) => hashToken(p.trim().toLowerCase()).slice(0, 32))].join(':');
}

/**
 * Counts one attempt and says whether it is allowed. The count is taken before the work is done,
 * in a single statement, so firing many requests at once cannot slip past the limit.
 */
export async function takeAttempt(
  db: DbClient,
  name: keyof typeof LIMITS,
  ...parts: string[]
): Promise<{ allowed: boolean; retryMinutes: number }> {
  const { max, seconds } = LIMITS[name];
  if (Math.random() < 0.01) await db.query('DELETE FROM rate_limits WHERE resets_at < NOW()');
  const res = await db.query<{ count: number; wait: string }>(
    `INSERT INTO rate_limits (key, count, resets_at)
     VALUES ($1, 1, NOW() + $2::int * INTERVAL '1 second')
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.resets_at <= NOW() THEN 1 ELSE rate_limits.count + 1 END,
       resets_at = CASE WHEN rate_limits.resets_at <= NOW() THEN EXCLUDED.resets_at ELSE rate_limits.resets_at END
     RETURNING count, EXTRACT(EPOCH FROM resets_at - NOW())::text AS wait`,
    [limitKey(name, ...parts), seconds]
  );
  const row = res.rows[0]!;
  return { allowed: row.count <= max, retryMinutes: Math.max(1, Math.ceil(Number(row.wait) / 60)) };
}

/** Gives back an attempt that turned out to be legitimate. */
export async function returnAttempt(db: DbClient, name: keyof typeof LIMITS, ...parts: string[]): Promise<void> {
  await db.query('UPDATE rate_limits SET count = GREATEST(count - 1, 0) WHERE key = $1', [limitKey(name, ...parts)]);
}

export function tooManyMessage(minutes: number): string {
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

/**
 * The visitor's address. Render sits behind Cloudflare, which sets cf-connecting-ip itself, while the
 * start of x-forwarded-for can be made up by the visitor. Elsewhere, the last hop is the one added by
 * the nearest proxy; without any proxy it can be faked, and the per-account limit is what still holds.
 */
export function clientIp(req: NextRequest): string {
  const hops = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (process.env.RENDER) return req.headers.get('cf-connecting-ip')?.trim() || hops[0] || 'unknown';
  return hops.at(-1) || 'unknown';
}
