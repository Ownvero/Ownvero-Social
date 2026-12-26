import crypto from 'node:crypto';
import { isDemoMode, type DbClient } from './db';
import { PermanentPublishError } from './providers/types';

/** A problem the visitor can understand and act on. */
export class AccountError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Who may create an account: anyone, or only people with an invite. */
export type SignupMode = 'open' | 'invite';

export function signupMode(): SignupMode {
  const value = process.env.SIGNUP_MODE?.trim().toLowerCase();
  // Anything unexpected closes the door rather than leaving it open.
  return !value || value === 'open' ? 'open' : 'invite';
}

export const SETUP_CODE_MIN = 16;

/** A real server without any account. The first one runs the app, so it must not go to whoever finds the address first. */
export async function needsSetup(db: DbClient): Promise<boolean> {
  if (process.env.NODE_ENV !== 'production' || isDemoMode()) return false;
  const res = await db.query<{ used: boolean }>('SELECT EXISTS (SELECT 1 FROM users) AS used');
  return !res.rows[0]!.used;
}

export function assertSetupCode(given: string | undefined): void {
  const expected = process.env.SETUP_CODE?.trim() ?? '';
  if (expected.length < SETUP_CODE_MIN) {
    throw new AccountError(
      `This server is not set up yet. The person who runs it has to set SETUP_CODE (at least ${SETUP_CODE_MIN} characters) and restart it.`,
      403
    );
  }
  const digest = (value: string) => crypto.createHash('sha256').update(value).digest();
  if (!crypto.timingSafeEqual(digest(expected), digest(given?.trim() ?? ''))) {
    throw new AccountError('That setup code is not right. It is the value of SETUP_CODE on the server.', 403);
  }
}

/** Off on a staging server: nothing is connected to, renewed on, read from or posted to a real platform. */
export const livePlatformsAllowed = () => !['off', 'false'].includes(process.env.LIVE_PLATFORMS?.trim().toLowerCase() ?? '');

export function assertLivePlatforms(): void {
  if (!livePlatformsAllowed()) {
    throw new PermanentPublishError('Real platforms are switched off on this server (LIVE_PLATFORMS=off). Use a practice channel.');
  }
}

/** A practice channel reports posts as published without sending them, so real customers must not get one. */
export const sandboxAllowed = () => isDemoMode() || process.env.ALLOW_SANDBOX_CHANNELS === 'true';

export const isStaging = () => process.env.APP_ENVIRONMENT?.trim().toLowerCase() === 'staging';

export const maxOwnedWorkspaces = () => {
  const value = Number(process.env.MAX_WORKSPACES_PER_USER || 10);
  return Number.isInteger(value) && value > 0 ? value : 10;
};
