import crypto from 'node:crypto';
import type { DbClient } from './db';
import { createWorkspaceFor, recordAuditLog } from './auth';
import { hashPassword, hashToken } from './crypto';
import { AccountError, signupMode } from './access';
import type { WorkspaceRole } from '@/shared/contracts';

export { AccountError };

const TOKEN_HOURS = { verify: 24, reset: 1 } as const;

export async function issueToken(db: DbClient, userId: string, kind: keyof typeof TOKEN_HOURS): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('DELETE FROM auth_tokens WHERE user_id = $1 AND expires_at < NOW()', [userId]);
  await db.query(
    `INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at)
     VALUES ($1, $2, $3, NOW() + $4::int * INTERVAL '1 hour')`,
    [hashToken(token), userId, kind, TOKEN_HOURS[kind]]
  );
  return token;
}

/**
 * Confirms the address, but only for someone who also knows the password. Otherwise a stranger could
 * sign up with your email, and your click on the link would switch on an account they can get into.
 */
export async function confirmEmail(db: DbClient, userId: string, token: string): Promise<boolean> {
  const used = await db.query(
    `DELETE FROM auth_tokens WHERE token_hash = $1 AND user_id = $2 AND kind = 'verify' AND expires_at > NOW()
     RETURNING user_id`,
    [hashToken(token), userId]
  );
  if (!used.rows.length) return false;
  await db.query('UPDATE users SET email_verified_at = NOW() WHERE id = $1 AND email_verified_at IS NULL', [userId]);
  await db.query(`DELETE FROM auth_tokens WHERE user_id = $1 AND kind = 'verify'`, [userId]);
  return true;
}

/** Works once. Signs every device out, since the old password may be known to someone else. */
export async function resetPassword(db: DbClient, token: string, password: string) {
  return db.transaction(async (tx) => {
    const used = await tx.query<{ user_id: string }>(
      `DELETE FROM auth_tokens WHERE token_hash = $1 AND kind = 'reset' AND expires_at > NOW() RETURNING user_id`,
      [hashToken(token)]
    );
    const userId = used.rows[0]?.user_id;
    if (!userId) throw new AccountError('This reset link has expired or was already used. Ask for a new one.');
    // The link arrived by email, so it also proves the address.
    const user = await tx.query<{ email: string }>(
      `UPDATE users SET password_hash = $1, email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW()
       WHERE id = $2 RETURNING email`,
      [hashPassword(password), userId]
    );
    await tx.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    await tx.query('DELETE FROM auth_tokens WHERE user_id = $1', [userId]);
    await recordAuditLog(tx, { actorId: userId, action: 'user.password_reset', targetType: 'user', targetId: userId });
    return { userId, email: user.rows[0]!.email };
  });
}

export interface InviteInfo {
  id: string;
  workspaceId: string;
  workspaceName: string;
  email: string;
  role: WorkspaceRole;
}

export async function findInvite(db: DbClient, token: string, lock = false): Promise<InviteInfo> {
  const res = await db.query<{ id: string; workspace_id: string; name: string; email: string; role: WorkspaceRole }>(
    `SELECT i.id, i.workspace_id, w.name, i.email, i.role
     FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
     WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.expires_at > NOW()
     ${lock ? 'FOR UPDATE OF i' : ''}`,
    [hashToken(token)]
  );
  const row = res.rows[0];
  if (!row) throw new AccountError('This invite has expired, was cancelled or was already used. Ask for a new one.', 410);
  return { id: row.id, workspaceId: row.workspace_id, workspaceName: row.name, email: row.email, role: row.role };
}

export function assertInviteFor(invite: InviteInfo, email: string): void {
  if (invite.email !== email.trim().toLowerCase()) {
    throw new AccountError(`This invite is for ${invite.email}. Use that email address to accept it.`, 403);
  }
}

export async function acceptInvite(db: DbClient, userId: string, token: string): Promise<InviteInfo> {
  return db.transaction(async (tx) => {
    const invite = await findInvite(tx, token, true);
    const user = await tx.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
    assertInviteFor(invite, user.rows[0]?.email ?? '');
    // Someone already in the team keeps the role they have.
    await tx.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [invite.workspaceId, userId, invite.role]
    );
    await tx.query('UPDATE workspace_invites SET accepted_at = NOW() WHERE id = $1', [invite.id]);
    await recordAuditLog(tx, {
      workspaceId: invite.workspaceId, actorId: userId, action: 'invite.accepted', targetType: 'user', targetId: userId,
      details: { role: invite.role },
    });
    return invite;
  });
}

/** Someone removed from their only team would otherwise have nowhere to land, and could never sign in. */
export async function ensureWorkspace(db: DbClient, userId: string): Promise<string> {
  return db.transaction(async (tx) => {
    const user = await tx.query<{ name: string; is_operator: boolean }>('SELECT name, is_operator FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const first = await tx.query<{ workspace_id: string }>(
      'SELECT workspace_id FROM workspace_members WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1',
      [userId]
    );
    if (first.rows[0]) return first.rows[0].workspace_id;
    if (signupMode() === 'invite' && !user.rows[0]!.is_operator) {
      throw new AccountError('You are not in a team on this server. Ask for an invite, and open its link to sign in.', 403);
    }
    return createWorkspaceFor(tx, userId, `${user.rows[0]!.name}'s Workspace`);
  });
}

/** Takes someone out of a team, along with the other ways back in that they created. */
export async function removeMember(
  db: DbClient,
  input: { workspaceId: string; actorId: string; actorRole: WorkspaceRole; userId: string }
): Promise<void> {
  if (input.userId === input.actorId) throw new AccountError('You cannot remove yourself.');
  await db.transaction(async (tx) => {
    const target = await tx.query<{ role: WorkspaceRole }>(
      'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 FOR UPDATE',
      [input.workspaceId, input.userId]
    );
    const role = target.rows[0]?.role;
    if (!role) throw new AccountError('That person is not in this team.', 404);
    if (role === 'OWNER' || (role === 'ADMIN' && input.actorRole !== 'OWNER')) {
      throw new AccountError(role === 'OWNER' ? 'The owner cannot be removed.' : 'Only the owner can remove an admin.', 403);
    }
    const ids = [input.workspaceId, input.userId];
    await tx.query('DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', ids);
    await tx.query('DELETE FROM workspace_invites WHERE workspace_id = $1 AND invited_by = $2 AND accepted_at IS NULL', ids);
    await tx.query('UPDATE api_keys SET revoked_at = NOW() WHERE workspace_id = $1 AND created_by = $2 AND revoked_at IS NULL', ids);
    await recordAuditLog(tx, {
      workspaceId: input.workspaceId, actorId: input.actorId, action: 'member.removed', targetType: 'user', targetId: input.userId,
    });
  });
}
