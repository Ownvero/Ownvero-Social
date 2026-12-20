import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { getDb, isDemoMode, type DbClient } from './db';
import { hashPassword, hashToken, randomId, verifyPassword } from './crypto';
import type { WorkspaceRole } from '@/shared/contracts';

export const SESSION_COOKIE_NAME = 'ownvero_social_session';
const SESSION_TTL_DAYS = 14;

export interface AuthenticatedContext {
  user: {
    id: string;
    email: string;
    name: string;
    isOperator: boolean;
  };
  workspace: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    requireApproval: boolean;
    role: WorkspaceRole;
  };
  workspaces: Array<{
    id: string;
    name: string;
    slug: string;
    timezone: string;
    requireApproval: boolean;
    role: WorkspaceRole;
  }>;
  authMethod: 'session' | 'demo' | 'api_key';
}

export function roleRank(role: WorkspaceRole): number {
  switch (role) {
    case 'OWNER':
      return 4;
    case 'ADMIN':
      return 3;
    case 'EDITOR':
      return 2;
    case 'VIEWER':
      return 1;
  }
}

export function hasMinRole(actual: WorkspaceRole, required: WorkspaceRole): boolean {
  return roleRank(actual) >= roleRank(required);
}

export async function createUserWithWorkspace(
  db: DbClient,
  input: { email: string; name: string; password: string; workspaceName?: string; isOperator?: boolean }
): Promise<{ userId: string; workspaceId: string }> {
  const email = input.email.trim().toLowerCase();
  const userId = randomId('usr');
  const workspaceId = randomId('ws');
  const wsName = input.workspaceName?.trim() || `${input.name.trim()}'s Workspace`;
  const slugBase = wsName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const slug = `${slugBase || 'workspace'}-${crypto.randomBytes(3).toString('hex')}`;

  await db.transaction(async (tx) => {
    const existingCount = await tx.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM users');
    const isFirstUser = Number(existingCount.rows[0]?.c ?? 0) === 0;

    await tx.query(
      `INSERT INTO users (id, email, name, password_hash, is_operator)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, email, input.name.trim(), hashPassword(input.password), input.isOperator ?? isFirstUser]
    );

    await tx.query(
      `INSERT INTO workspaces (id, name, slug, timezone)
       VALUES ($1, $2, $3, $4)`,
      [workspaceId, wsName, slug, 'UTC']
    );

    await tx.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'OWNER')`,
      [workspaceId, userId]
    );
  });

  return { userId, workspaceId };
}

export async function authenticatePassword(
  db: DbClient,
  email: string,
  password: string
): Promise<{ userId: string; defaultWorkspaceId: string | null } | null> {
  const normalized = email.trim().toLowerCase();
  const res = await db.query<{ id: string; password_hash: string }>(
    'SELECT id, password_hash FROM users WHERE email = $1',
    [normalized]
  );
  const user = res.rows[0];
  if (!user || !verifyPassword(password, user.password_hash)) {
    return null;
  }
  const wsRes = await db.query<{ workspace_id: string }>(
    'SELECT workspace_id FROM workspace_members WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1',
    [user.id]
  );
  return { userId: user.id, defaultWorkspaceId: wsRes.rows[0]?.workspace_id ?? null };
}

export async function createSession(
  db: DbClient,
  userId: string,
  activeWorkspaceId?: string | null
): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString('base64url');
  const sessionId = randomId('ses');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000);
  await db.query(
    `INSERT INTO sessions (id, user_id, token_hash, active_workspace_id, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [sessionId, userId, hashToken(token), activeWorkspaceId ?? null, expiresAt.toISOString()]
  );
  return { token, expiresAt };
}

export async function revokeSession(db: DbClient, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

async function loadUserContext(
  db: DbClient,
  userId: string,
  preferredWorkspaceId: string | null,
  authMethod: 'session' | 'demo'
): Promise<AuthenticatedContext | null> {
  const userRes = await db.query<{ id: string; email: string; name: string; is_operator: boolean }>(
    'SELECT id, email, name, is_operator FROM users WHERE id = $1',
    [userId]
  );
  const user = userRes.rows[0];
  if (!user) return null;

  const wsRes = await db.query<{
    id: string;
    name: string;
    slug: string;
    timezone: string;
    require_approval: boolean;
    role: WorkspaceRole;
  }>(
    `SELECT w.id, w.name, w.slug, w.timezone, w.require_approval, m.role
     FROM workspace_members m
     JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = $1
     ORDER BY m.created_at ASC`,
    [user.id]
  );
  if (!wsRes.rows.length) return null;

  const workspaces = wsRes.rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    timezone: row.timezone,
    requireApproval: row.require_approval,
    role: row.role,
  }));

  const active =
    (preferredWorkspaceId ? workspaces.find((w) => w.id === preferredWorkspaceId) : undefined) ??
    workspaces[0]!;

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      isOperator: user.is_operator,
    },
    workspace: active,
    workspaces,
    authMethod,
  };
}

export async function resolveAuthFromRequest(
  req?: NextRequest,
  dbOverride?: DbClient
): Promise<AuthenticatedContext | null> {
  const db = dbOverride ?? (await getDb());

  // 1. Check Bearer / X-API-Key for public API clients
  const authHeader = req?.headers.get('authorization') ?? '';
  const apiKeyHeader = req?.headers.get('x-api-key') ?? '';
  const rawApiKey = authHeader.startsWith('Bearer ovp_')
    ? authHeader.slice('Bearer '.length).trim()
    : apiKeyHeader.startsWith('ovp_')
      ? apiKeyHeader.trim()
      : '';

  if (rawApiKey) {
    const keyHash = hashToken(rawApiKey);
    const keyRes = await db.query<{ id: string; workspace_id: string; created_by: string | null }>(
      `SELECT id, workspace_id, created_by
       FROM api_keys
       WHERE key_hash = $1 AND revoked_at IS NULL`,
      [keyHash]
    );
    const keyRow = keyRes.rows[0];
    if (!keyRow) return null;

    await db.query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1', [keyRow.id]);

    const wsRes = await db.query<{
      id: string;
      name: string;
      slug: string;
      timezone: string;
      require_approval: boolean;
    }>('SELECT id, name, slug, timezone, require_approval FROM workspaces WHERE id = $1', [
      keyRow.workspace_id,
    ]);
    const ws = wsRes.rows[0];
    if (!ws) return null;

    const workspace = {
      id: ws.id,
      name: ws.name,
      slug: ws.slug,
      timezone: ws.timezone,
      requireApproval: ws.require_approval,
      role: 'ADMIN' as WorkspaceRole,
    };
    return {
      user: {
        id: keyRow.created_by ?? `apikey:${keyRow.id}`,
        email: 'api@workspace.local',
        name: 'Workspace API Key',
        isOperator: false,
      },
      workspace,
      workspaces: [workspace],
      authMethod: 'api_key',
    };
  }

  // 2. Check session cookie
  let token = req?.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    try {
      const store = await cookies();
      token = store.get(SESSION_COOKIE_NAME)?.value;
    } catch {
      token = undefined;
    }
  }

  const workspaceHeader = req?.headers.get('x-workspace-id') ?? null;

  if (token) {
    const sesRes = await db.query<{
      user_id: string;
      active_workspace_id: string | null;
      expires_at: string;
    }>(
      `SELECT user_id, active_workspace_id, expires_at
       FROM sessions
       WHERE token_hash = $1 AND expires_at > NOW()`,
      [hashToken(token)]
    );
    const ses = sesRes.rows[0];
    if (ses) {
      return loadUserContext(db, ses.user_id, workspaceHeader ?? ses.active_workspace_id, 'session');
    }
  }

  // 3. Explicit DEMO_MODE zero-login evaluation fallback
  if (isDemoMode()) {
    const demoUser = await db.query<{ id: string }>(
      "SELECT id FROM users WHERE email = 'demo@ownvero.local' LIMIT 1"
    );
    if (demoUser.rows[0]) {
      return loadUserContext(db, demoUser.rows[0].id, workspaceHeader, 'demo');
    }
  }

  return null;
}

export async function recordAuditLog(
  db: DbClient,
  input: {
    workspaceId?: string | null;
    actorId?: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (id, workspace_id, actor_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      randomId('aud'),
      input.workspaceId ?? null,
      input.actorId ?? null,
      input.action,
      input.targetType,
      input.targetId ?? null,
      JSON.stringify(input.details ?? {}),
    ]
  );
}
