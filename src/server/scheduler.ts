import type { DbClient } from './db';
import { decryptSecret, encryptSecret, randomId } from './crypto';
import { getProviderAdapter, simulateSandboxPublish } from './providers/registry';
import {
  PermanentPublishError,
  type PublishRequest,
  type PublishResult,
  type ResolvedMediaItem,
} from './providers/types';
import { MAX_PUBLISH_ATTEMPTS, computeNextRepeatDate, computeRetryDelayMs } from './domain/queue';
import { dispatchWorkspaceWebhooks } from './webhooks';
import {
  PROVIDER_CATALOG,
  type PostFormat,
  type ProviderId,
  type RepeatInterval,
  type SlideItem,
  type VariantSettings,
} from '@/shared/contracts';

interface ClaimedVariant {
  id: string;
  post_id: string;
  workspace_id: string;
  channel_id: string;
  provider: ProviderId;
  format: PostFormat;
  items: SlideItem[];
  settings: VariantSettings;
  first_comment: string | null;
  attempt_count: number;
  scheduled_at: string | null;
}

export type PublishExecutor = (
  providerId: ProviderId,
  connectionMode: 'live' | 'sandbox',
  request: PublishRequest
) => Promise<PublishResult>;

const defaultPublishExecutor: PublishExecutor = async (providerId, connectionMode, request) => {
  if (connectionMode === 'sandbox') {
    return simulateSandboxPublish(providerId, request);
  }
  const adapter = getProviderAdapter(providerId);
  return adapter.publish(request);
};

async function syncParentPostStatus(db: DbClient, postId: string): Promise<string> {
  const res = await db.query<{ status: string }>('SELECT status FROM post_variants WHERE post_id = $1', [
    postId,
  ]);
  const statuses = res.rows.map((r) => r.status);
  if (!statuses.length) return 'DRAFT';

  let nextStatus = 'QUEUED';
  if (statuses.every((s) => s === 'PUBLISHED')) {
    nextStatus = 'PUBLISHED';
  } else if (statuses.every((s) => s === 'FAILED')) {
    nextStatus = 'FAILED';
  } else if (statuses.some((s) => s === 'PUBLISHING')) {
    nextStatus = 'PUBLISHING';
  } else if (statuses.some((s) => s === 'PUBLISHED') && statuses.some((s) => s === 'FAILED')) {
    nextStatus = 'PARTIAL';
  } else if (statuses.some((s) => s === 'QUEUED')) {
    nextStatus = 'QUEUED';
  }

  await db.query(
    `UPDATE posts
     SET status = $1,
         published_at = CASE WHEN $1 IN ('PUBLISHED', 'PARTIAL') AND published_at IS NULL THEN NOW() ELSE published_at END,
         updated_at = NOW()
     WHERE id = $2`,
    [nextStatus, postId]
  );

  return nextStatus;
}

async function maybeSpawnRecurringPost(db: DbClient, postId: string): Promise<string | null> {
  const postRes = await db.query<{
    id: string;
    workspace_id: string;
    created_by: string | null;
    title: string;
    global_content: string;
    scheduled_at: string | null;
    repeat_interval: RepeatInterval;
    repeat_until: string | null;
    short_link_enabled: boolean;
  }>(
    `SELECT id, workspace_id, created_by, title, global_content, scheduled_at,
            repeat_interval, repeat_until, short_link_enabled
     FROM posts WHERE id = $1`,
    [postId]
  );
  const post = postRes.rows[0];
  if (!post || post.repeat_interval === 'NONE') return null;

  // Guard against double-spawning for the same parent occurrence
  const existingChild = await db.query<{ id: string }>(
    'SELECT id FROM posts WHERE parent_post_id = $1 LIMIT 1',
    [post.id]
  );
  if (existingChild.rows.length > 0) return null;

  const baseDate = post.scheduled_at ? new Date(post.scheduled_at) : new Date();
  const nextDate = computeNextRepeatDate(baseDate, post.repeat_interval);
  if (!nextDate) return null;
  if (post.repeat_until && nextDate.getTime() > new Date(post.repeat_until).getTime()) return null;

  const newPostId = randomId('pst');
  const variants = await db.query<{
    channel_id: string;
    provider: string;
    format: string;
    items: unknown;
    settings: unknown;
    first_comment: string | null;
    first_comment_delay_minutes: number;
  }>(
    `SELECT channel_id, provider, format, items, settings, first_comment, first_comment_delay_minutes
     FROM post_variants WHERE post_id = $1`,
    [post.id]
  );

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO posts (
         id, workspace_id, created_by, title, global_content, status,
         scheduled_at, repeat_interval, repeat_until, parent_post_id, short_link_enabled
       ) VALUES ($1, $2, $3, $4, $5, 'QUEUED', $6, $7, $8, $9, $10)`,
      [
        newPostId,
        post.workspace_id,
        post.created_by,
        post.title,
        post.global_content,
        nextDate.toISOString(),
        post.repeat_interval,
        post.repeat_until,
        post.id,
        post.short_link_enabled,
      ]
    );

    for (const v of variants.rows) {
      await tx.query(
        `INSERT INTO post_variants (
           id, post_id, workspace_id, channel_id, provider, format,
           items, settings, first_comment, first_comment_delay_minutes,
           status, scheduled_at, next_attempt_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, 'QUEUED', $11, $11)`,
        [
          randomId('var'),
          newPostId,
          post.workspace_id,
          v.channel_id,
          v.provider,
          v.format,
          JSON.stringify(v.items),
          JSON.stringify(v.settings),
          v.first_comment,
          v.first_comment_delay_minutes,
          nextDate.toISOString(),
        ]
      );
    }
  });

  return newPostId;
}

const LEASE_MS = 5 * 60_000;

export async function processDueVariants(
  db: DbClient,
  options?: {
    batchSize?: number;
    now?: Date;
    executor?: PublishExecutor;
    skipWebhooks?: boolean;
  }
): Promise<{ claimed: number; published: number; retried: number; failed: number }> {
  const batchSize = options?.batchSize ?? 10;
  const now = options?.now ?? new Date();
  const executor = options?.executor ?? defaultPublishExecutor;
  const leaseUntil = new Date(now.getTime() + LEASE_MS).toISOString();

  // Atomically claim due variants using FOR UPDATE SKIP LOCKED
  const claimed = await db.transaction(async (tx) => {
    const dueRes = await tx.query<ClaimedVariant>(
      `SELECT id, post_id, workspace_id, channel_id, provider, format, items,
              settings, first_comment, attempt_count, scheduled_at
       FROM post_variants
       WHERE (
         status = 'QUEUED'
         AND COALESCE(next_attempt_at, scheduled_at, created_at) <= $1::timestamptz
       ) OR (
         status = 'PUBLISHING'
         AND lease_until IS NOT NULL
         AND lease_until < $1::timestamptz
       )
       ORDER BY COALESCE(next_attempt_at, scheduled_at, created_at) ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [now.toISOString(), batchSize]
    );

    for (const row of dueRes.rows) {
      await tx.query(
        `UPDATE post_variants
         SET status = 'PUBLISHING',
             lease_until = $1::timestamptz,
             attempt_count = attempt_count + 1,
             updated_at = NOW()
         WHERE id = $2`,
        [leaseUntil, row.id]
      );
    }

    return dueRes.rows;
  });

  let published = 0;
  let retried = 0;
  let failed = 0;

  // Uploads can outlast the lease. Without renewal another worker would claim and post them again.
  const pending = new Set(claimed.map((v) => v.id));
  const renewal = setInterval(() => {
    db.query(
      `UPDATE post_variants SET lease_until = $1::timestamptz
       WHERE id = ANY($2::text[]) AND status = 'PUBLISHING'`,
      [new Date(Date.now() + LEASE_MS).toISOString(), [...pending]]
    ).catch((err) => console.error('[scheduler] lease renewal failed:', err instanceof Error ? err.message : err));
  }, 60_000);
  renewal.unref?.();

  try {
    for (const variant of claimed) {
      const attempt = variant.attempt_count + 1;
      try {
        // Only reachable when the server died mid-publish every time; stop instead of looping forever.
        if (attempt > MAX_PUBLISH_ATTEMPTS) {
          throw new PermanentPublishError('Publishing was interrupted too many times. Check the channel before retrying.');
        }
        const chRes = await db.query<{
          id: string;
          provider: ProviderId;
          external_account_id: string;
          username: string;
          connection_mode: 'live' | 'sandbox';
          status: string;
          access_token_enc: string;
          refresh_token_enc: string | null;
          token_expires_at: string | null;
          metadata: Record<string, unknown>;
        }>(
          `SELECT id, provider, external_account_id, username, connection_mode, status,
                access_token_enc, refresh_token_enc, token_expires_at, metadata
         FROM social_channels WHERE id = $1`,
          [variant.channel_id]
        );
        const channel = chRes.rows[0];
        if (!channel || channel.status === 'DISCONNECTED') {
          throw new Error('Connected social channel is missing or disconnected.');
        }

        let accessToken = decryptSecret(channel.access_token_enc);

        // Proactive token refresh when live token expires within 15 minutes
        if (
          channel.connection_mode === 'live' &&
          channel.token_expires_at &&
          new Date(channel.token_expires_at).getTime() < now.getTime() + 15 * 60_000
        ) {
          const adapter = getProviderAdapter(channel.provider);
          if (adapter.refreshToken && channel.refresh_token_enc) {
            const refreshed = await adapter
              .refreshToken(decryptSecret(channel.refresh_token_enc), accessToken)
              .catch(async (err: unknown) => {
                if (!(err instanceof Error) || !/invalid_grant/.test(err.message)) throw err;
                const message = `${PROVIDER_CATALOG[channel.provider].shortName} access has expired or was revoked. Reconnect it on the Channels page, then publish again.`;
                await db.query(
                  `UPDATE social_channels SET status = 'REFRESH_REQUIRED', last_error = $1, updated_at = NOW() WHERE id = $2`,
                  [message, channel.id]
                );
                throw new PermanentPublishError(message);
              });
            accessToken = refreshed.accessToken;
            const nextExpiry = refreshed.expiresInSeconds
              ? new Date(now.getTime() + refreshed.expiresInSeconds * 1000).toISOString()
              : null;
            await db.query(
              `UPDATE social_channels
             SET access_token_enc = $1,
                 refresh_token_enc = COALESCE($2, refresh_token_enc),
                 token_expires_at = COALESCE($3::timestamptz, token_expires_at),
                 status = 'CONNECTED',
                 last_error = NULL,
                 updated_at = NOW()
             WHERE id = $4`,
              [
                encryptSecret(refreshed.accessToken),
                refreshed.refreshToken ? encryptSecret(refreshed.refreshToken) : null,
                nextExpiry,
                channel.id,
              ]
            );
          }
        }

        // Resolve all media IDs referenced in slides
        const items = Array.isArray(variant.items) ? variant.items : [];
        const thumbnailId = variant.settings?.thumbnailMediaId;
      const allMediaIds = [
        ...new Set([...items.flatMap((i) => i.mediaIds ?? []), ...(thumbnailId ? [thumbnailId] : [])]),
      ];
        const mediaById: Record<string, ResolvedMediaItem> = {};
        if (allMediaIds.length > 0) {
          const medRes = await db.query<{
            id: string;
            public_url: string;
            mime_type: string;
            kind: 'image' | 'video';
            filename: string;
            alt_text: string;
          }>(
            `SELECT id, public_url, mime_type, kind, filename, alt_text
           FROM media_assets
           WHERE workspace_id = $1 AND id = ANY($2::text[])`,
            [variant.workspace_id, allMediaIds]
          );
          for (const m of medRes.rows) {
            mediaById[m.id] = {
              id: m.id,
              publicUrl: m.public_url,
              mimeType: m.mime_type,
              kind: m.kind,
              filename: m.filename,
              altText: m.alt_text,
            };
          }
        }

        // Check channel-level enabled AFTER_PUBLISH auto-plug if variant has no explicit firstComment
        let effectiveFirstComment = variant.first_comment;
        if (!effectiveFirstComment) {
          const plugRes = await db.query<{ id: string; content: string }>(
            `SELECT id, content FROM auto_plugs
           WHERE workspace_id = $1
             AND enabled = TRUE
             AND trigger_type = 'AFTER_PUBLISH'
             AND (channel_id IS NULL OR channel_id = $2)
           ORDER BY channel_id NULLS LAST, created_at ASC
           LIMIT 1`,
            [variant.workspace_id, channel.id]
          );
          if (plugRes.rows[0]) {
            effectiveFirstComment = plugRes.rows[0].content;
            await db.query(
              `UPDATE auto_plugs SET trigger_count = trigger_count + 1, last_triggered_at = NOW() WHERE id = $1`,
              [plugRes.rows[0].id]
            );
          }
        }

        const result = await executor(channel.provider, channel.connection_mode, {
          externalAccountId: channel.external_account_id,
          username: channel.username,
          accessToken,
          metadata: channel.metadata ?? {},
          format: variant.format,
          items,
          mediaById,
          settings: variant.settings ?? {},
          firstComment: effectiveFirstComment,
        });

        await db.query(
          `UPDATE post_variants
         SET status = 'PUBLISHED',
             published_at = NOW(),
             external_post_id = $1,
             external_url = $2,
             first_comment_external_id = $3,
             lease_until = NULL,
             last_error = $5,
             updated_at = NOW()
         WHERE id = $4`,
          [result.externalPostId, result.externalUrl, result.firstCommentExternalId ?? null, variant.id, result.warning?.slice(0, 1000) ?? null]
        );

        const postStatus = await syncParentPostStatus(db, variant.post_id);
        if (postStatus === 'PUBLISHED') {
          await maybeSpawnRecurringPost(db, variant.post_id);
        }

        if (!options?.skipWebhooks) {
          await dispatchWorkspaceWebhooks(db, variant.workspace_id, 'post.published', {
            postId: variant.post_id,
            variantId: variant.id,
            channelId: variant.channel_id,
            provider: variant.provider,
            externalPostId: result.externalPostId,
            externalUrl: result.externalUrl,
          });
        }

        published++;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown publishing failure';
        const delayMs = err instanceof PermanentPublishError ? null : computeRetryDelayMs(attempt);

        if (delayMs !== null) {
          const nextAttempt = new Date(now.getTime() + delayMs).toISOString();
          await db.query(
            `UPDATE post_variants
           SET status = 'QUEUED',
               next_attempt_at = $1::timestamptz,
               lease_until = NULL,
               last_error = $2,
               updated_at = NOW()
           WHERE id = $3`,
            [nextAttempt, message.slice(0, 1000), variant.id]
          );
          retried++;
        } else {
          await db.query(
            `UPDATE post_variants
           SET status = 'FAILED',
               lease_until = NULL,
               last_error = $1,
               updated_at = NOW()
           WHERE id = $2`,
            [message.slice(0, 1000), variant.id]
          );
          await syncParentPostStatus(db, variant.post_id);
          if (!options?.skipWebhooks) {
            await dispatchWorkspaceWebhooks(db, variant.workspace_id, 'post.failed', {
              postId: variant.post_id,
              variantId: variant.id,
              channelId: variant.channel_id,
              provider: variant.provider,
              error: message.slice(0, 500),
            });
          }
          failed++;
        }
      } finally {
        pending.delete(variant.id);
      }
    }
  } finally {
    clearInterval(renewal);
  }

  return { claimed: claimed.length, published, retried, failed };
}

const PUBLISH_WAIT_MS = 20_000;

export interface PublishOutcome {
  state: 'published' | 'failed' | 'in_progress';
  errors: string[];
}

/**
 * Publishes due posts and reports on one of them. A large video can take minutes, so after a short
 * wait the upload carries on in the background rather than holding the request open until a proxy
 * drops it, which would look like a failure and invite a duplicate post.
 */
export async function publishPostNow(db: DbClient, postId: string): Promise<PublishOutcome> {
  const work = processDueVariants(db, { batchSize: 10 }).catch((err) => {
    console.error('[scheduler] publish now failed:', err instanceof Error ? err.message : err);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, PUBLISH_WAIT_MS)))]);
  clearTimeout(timer);

  const res = await db.query<{ provider: ProviderId; status: string; last_error: string | null }>(
    'SELECT provider, status, last_error FROM post_variants WHERE post_id = $1',
    [postId]
  );
  const errors = res.rows
    .filter((v) => v.last_error && v.status !== 'PUBLISHED')
    .map(
      (v) =>
        `${PROVIDER_CATALOG[v.provider].shortName}: ${v.last_error}${v.status === 'QUEUED' ? ' (will retry automatically)' : ''}`
    );
  if (errors.length > 0) return { state: 'failed', errors };
  if (!res.rows.every((v) => v.status === 'PUBLISHED')) return { state: 'in_progress', errors };
  const warnings = res.rows.flatMap((v) =>
    v.last_error ? [`${PROVIDER_CATALOG[v.provider].shortName}: ${v.last_error}`] : []
  );
  return { state: 'published', errors: warnings };
}
