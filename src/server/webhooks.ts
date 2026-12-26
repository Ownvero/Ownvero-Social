import type { DbClient } from './db';
import { postToPublicUrl } from './net-guard';
import { decryptSecret, randomId, signWebhookPayload } from './crypto';

export async function dispatchWorkspaceWebhooks(
  db: DbClient,
  workspaceId: string,
  event: string,
  payload: Record<string, unknown>
): Promise<number> {
  const res = await db.query<{
    id: string;
    url: string;
    secret_enc: string;
    events: string[];
  }>(
    `SELECT id, url, secret_enc, events
     FROM webhooks
     WHERE workspace_id = $1 AND enabled = TRUE`,
    [workspaceId]
  );

  // Together, so a team's slow receivers hold up its post for one time limit and not one after another.
  const deliver = async (hook: (typeof res.rows)[number]): Promise<number> => {
    const subscribed = Array.isArray(hook.events) ? hook.events : [];
    if (!subscribed.includes(event) && !subscribed.includes('*')) return 0;

    const timestamp = String(Math.floor(Date.now() / 1000));
    const envelope = { event, workspaceId, timestamp, data: payload };
    const rawBody = JSON.stringify(envelope);
    let signature = '';
    try {
      const secret = decryptSecret(hook.secret_enc);
      signature = signWebhookPayload(secret, timestamp, rawBody);
    } catch {
      return 0;
    }

    let status: number | null = null;
    let bodyText = '';
    try {
      const reply = await postToPublicUrl(hook.url, {
        headers: {
          'Content-Type': 'application/json',
          'X-Ownvero-Event': event,
          'X-Ownvero-Timestamp': timestamp,
          'X-Ownvero-Signature': signature,
        },
        body: rawBody,
        timeoutMs: 5000,
        maxReplyBytes: 500,
      });
      status = reply.status;
      // PostgreSQL text cannot hold a zero byte, which a binary reply may contain.
      bodyText = reply.text.replaceAll('\0', '');
    } catch (err) {
      status = 0;
      bodyText = err instanceof Error ? err.message.slice(0, 500) : 'Network failure';
    }

    await db.query(
      `INSERT INTO webhook_deliveries (id, webhook_id, workspace_id, event, payload, response_status, response_body)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [randomId('whd'), hook.id, workspaceId, event, rawBody, status, bodyText]
    );
    await db.query(
      `UPDATE webhooks SET last_status = $1, last_triggered_at = NOW() WHERE id = $2`,
      [status, hook.id]
    );
    return 1;
  };

  const sent = await Promise.all(res.rows.map(deliver));
  return sent.reduce((sum, n) => sum + n, 0);
}
