import type { DbClient } from './db';
import { getAccessToken, markReconnectRequired, type ChannelCredentials } from './channel-token';
import { decryptSecret, randomId } from './crypto';
import { PLATFORM_LINK_SECONDS, signedMediaUrl } from './media';
import { getProviderAdapter, simulateSandboxPublish } from './providers/registry';
import {
  PermanentPublishError,
  ProviderHttpError,
  ReconnectRequiredError,
  type PublishRequest,
  type PublishResult,
  type ResolvedMediaItem,
} from './providers/types';
import { MAX_PUBLISH_ATTEMPTS, computeRetryDelayMs, nextFutureRepeat } from './domain/queue';
import { dispatchWorkspaceWebhooks } from './webhooks';
import {
  PROVIDER_CATALOG,
  type PostFormat,
  type ProviderId,
  type RepeatInterval,
  type SlideItem,
  type VariantSettings,
} from '@/shared/contracts';
import { getPostForm } from '@/shared/post-form';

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

/** The caller holds the lock on the post row, so channels finishing at the same moment cannot overwrite each other. */
async function syncParentPostStatus(tx: DbClient, postId: string): Promise<string> {
  const res = await tx.query<{ status: string }>('SELECT status FROM post_variants WHERE post_id = $1', [postId]);
  const statuses = res.rows.map((r) => r.status);
  if (!statuses.length) return 'DRAFT';

  let nextStatus = 'QUEUED';
  if (statuses.every((s) => s === 'PUBLISHED')) {
    nextStatus = 'PUBLISHED';
  } else if (statuses.every((s) => s === 'FAILED')) {
    nextStatus = 'FAILED';
  } else if (statuses.some((s) => s === 'PUBLISHING')) {
    nextStatus = 'PUBLISHING';
  } else if (statuses.some((s) => s === 'QUEUED')) {
    nextStatus = 'QUEUED';
  } else if (statuses.some((s) => s === 'PUBLISHED') && statuses.some((s) => s === 'FAILED')) {
    nextStatus = 'PARTIAL';
  }

  await tx.query(
    `UPDATE posts
     SET status = $1,
         published_at = CASE WHEN $1 IN ('PUBLISHED', 'PARTIAL') AND published_at IS NULL THEN NOW() ELSE published_at END,
         updated_at = NOW()
     WHERE id = $2`,
    [nextStatus, postId]
  );

  return nextStatus;
}

async function spawnRecurringPost(tx: DbClient, postId: string, now: Date): Promise<string | null> {
  const postRes = await tx.query<{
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
  const existingChild = await tx.query<{ id: string }>(
    'SELECT id FROM posts WHERE parent_post_id = $1 LIMIT 1',
    [post.id]
  );
  if (existingChild.rows.length > 0) return null;

  const nextDate = nextFutureRepeat(post.scheduled_at ? new Date(post.scheduled_at) : now, post.repeat_interval, now);
  if (!nextDate) return null;
  if (post.repeat_until && nextDate.getTime() > new Date(post.repeat_until).getTime()) return null;

  const newPostId = randomId('pst');
  const variants = await tx.query<{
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

  return newPostId;
}

/** Runs once a channel has reached its final state. A failure here must never undo or repeat the publishing. */
async function settlePost(db: DbClient, postId: string, now: Date): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const locked = await tx.query('SELECT id FROM posts WHERE id = $1 FOR UPDATE', [postId]);
      if (!locked.rows[0]) return;
      const status = await syncParentPostStatus(tx, postId);
      // One channel failing does not end the series on the others.
      if (status === 'PUBLISHED' || status === 'PARTIAL') await spawnRecurringPost(tx, postId, now);
    });
  } catch (err) {
    console.error('[scheduler] could not update a finished post:', describe(err));
  }
}

/** A worker that stopped between publishing and bookkeeping would otherwise end a repeating series for good. */
async function settleForgotten(db: DbClient, now: Date): Promise<void> {
  const res = await db.query<{ id: string }>(
    `SELECT p.id FROM posts p
     WHERE p.status IN ('QUEUED', 'PUBLISHING') AND p.updated_at < NOW() - interval '2 minutes'
       AND EXISTS (SELECT 1 FROM post_variants v WHERE v.post_id = p.id AND v.updated_at < NOW() - interval '2 minutes')
       AND NOT EXISTS (SELECT 1 FROM post_variants v WHERE v.post_id = p.id AND v.status NOT IN ('PUBLISHED', 'FAILED'))
     LIMIT 20`
  );
  for (const row of res.rows) await settlePost(db, row.id, now);
}

const LEASE_MS = 5 * 60_000;
const RENEW_EVERY_MS = 60_000;
/** Any fixed number: only one worker picks a post at a time. */
const CLAIM_LOCK = 727_001;

const describe = (err: unknown) => (err instanceof Error ? err.message : 'Unknown publishing failure');

/** Another worker took over, or the post was deleted. Nothing was sent, and nothing may be written. */
class LeaseLostError extends Error {}

const uncertainMessage = (provider: ProviderId, reason: string) => {
  const name = PROVIDER_CATALOG[provider].shortName;
  return `${name} did not confirm this post, so it may already be live. Check ${name} before you publish it again. (${reason})`;
};

interface Claim {
  variant: ClaimedVariant;
  owner: string;
  /** A previous worker stopped after the post may have gone live. */
  uncertain: boolean;
}

/** Takes the next due post, skipping channels that are already publishing: posts on one account go out in order. */
async function claimNext(db: DbClient, now: Date, postId: string | null): Promise<Claim | null> {
  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [CLAIM_LOCK]);
    const res = await tx.query<ClaimedVariant & { publish_started_at: string | null; status: string }>(
      `SELECT v.id, v.post_id, v.workspace_id, v.channel_id, v.provider, v.format, v.items,
              v.settings, v.first_comment, v.attempt_count, v.scheduled_at, v.status, v.publish_started_at
       FROM post_variants v
       WHERE (
           (v.status = 'QUEUED' AND COALESCE(v.next_attempt_at, v.scheduled_at, v.created_at) <= $1::timestamptz)
           OR (v.status = 'PUBLISHING' AND v.lease_until < $1::timestamptz)
         )
         AND ($2::text IS NULL OR v.post_id = $2)
         AND NOT EXISTS (
           SELECT 1 FROM post_variants busy
           WHERE busy.channel_id = v.channel_id AND busy.id <> v.id
             AND busy.status = 'PUBLISHING' AND busy.lease_until >= $1::timestamptz
         )
       ORDER BY COALESCE(v.next_attempt_at, v.scheduled_at, v.created_at) ASC
       LIMIT 1
       FOR UPDATE OF v SKIP LOCKED`,
      [now.toISOString(), postId]
    );
    const row = res.rows[0];
    if (!row) return null;
    const uncertain = row.status === 'PUBLISHING' && row.publish_started_at !== null;
    const owner = randomId('lease');
    await tx.query(
      `UPDATE post_variants
       SET status = 'PUBLISHING', lease_owner = $1, lease_until = $2::timestamptz,
           attempt_count = attempt_count + $3, updated_at = NOW()
       WHERE id = $4`,
      [owner, new Date(now.getTime() + LEASE_MS).toISOString(), uncertain ? 0 : 1, row.id]
    );
    return { variant: row, owner, uncertain };
  });
}

/** The post is live, so losing this write would lose its link. Give a restarting database time to come back. */
async function persist(write: () => Promise<unknown>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await write();
      return;
    } catch (err) {
      if (attempt === 6) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
    }
  }
}

type Outcome = 'published' | 'retried' | 'failed' | 'lost';

interface ClaimOptions {
  clock: () => Date;
  executor: PublishExecutor;
  skipWebhooks?: boolean;
}

/** Uploads can outlast the lease. Without renewal another worker would claim and post them again. */
async function publishClaim(db: DbClient, claim: Claim, options: ClaimOptions): Promise<Outcome> {
  const renewal = setInterval(() => {
    db.query(
      `UPDATE post_variants SET lease_until = $1::timestamptz
       WHERE id = $2 AND lease_owner = $3 AND status = 'PUBLISHING'`,
      [new Date(Date.now() + LEASE_MS).toISOString(), claim.variant.id, claim.owner]
    ).catch((err) => console.error('[scheduler] lease renewal failed:', describe(err)));
  }, RENEW_EVERY_MS);
  renewal.unref?.();
  try {
    return await deliver(db, claim, options);
  } finally {
    clearInterval(renewal);
  }
}

async function deliver(db: DbClient, { variant, owner, uncertain }: Claim, options: ClaimOptions): Promise<Outcome> {
  const { clock, executor } = options;
  const attempt = variant.attempt_count + 1;
  let mayBeLive = false;

  const notify = async (event: string, payload: Record<string, unknown>) => {
    if (options.skipWebhooks) return;
    await dispatchWorkspaceWebhooks(db, variant.workspace_id, event, {
      postId: variant.post_id,
      variantId: variant.id,
      channelId: variant.channel_id,
      provider: variant.provider,
      ...payload,
    }).catch((err) => console.error('[scheduler] webhooks failed:', describe(err)));
  };

  const fail = async (message: string): Promise<Outcome> => {
    const res = await db.query(
      `UPDATE post_variants
       SET status = 'FAILED', lease_until = NULL, lease_owner = NULL, publish_started_at = NULL,
           last_error = $1, updated_at = NOW()
       WHERE id = $2 AND lease_owner = $3 RETURNING id`,
      [message.slice(0, 1000), variant.id, owner]
    );
    if (!res.rows[0]) return 'lost';
    await settlePost(db, variant.post_id, clock());
    await notify('post.failed', { error: message.slice(0, 500) });
    return 'failed';
  };

  if (uncertain) return fail(uncertainMessage(variant.provider, 'the server restarted while it was being sent'));

  let channel: ChannelCredentials & {
    external_account_id: string;
    username: string;
    connection_mode: 'live' | 'sandbox';
    status: string;
    metadata: Record<string, unknown>;
  };
  let result: PublishResult;
  let plugId: string | undefined;
  try {
    // Only reachable when the server died mid-publish every time; stop instead of looping forever.
    if (attempt > MAX_PUBLISH_ATTEMPTS) {
      return await fail('Publishing was interrupted too many times. Check the channel before retrying.');
    }
    const chRes = await db.query<typeof channel>(
      `SELECT id, provider, external_account_id, username, connection_mode, status,
              access_token_enc, refresh_token_enc, token_expires_at, metadata
       FROM social_channels WHERE id = $1 AND workspace_id = $2`,
      [variant.channel_id, variant.workspace_id]
    );
    const found = chRes.rows[0];
    if (!found || found.status === 'DISCONNECTED') {
      return await fail('Connected social channel is missing or disconnected.');
    }
    channel = found;
  } catch (err) {
    return retryOrFail(err);
  }

  try {
    const accessToken =
      channel.connection_mode === 'live'
        ? await getAccessToken(db, channel, clock().getTime())
        : decryptSecret(channel.access_token_enc);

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
        storage_driver: string;
        storage_key: string;
        mime_type: string;
        kind: 'image' | 'video';
        filename: string;
        bytes: number;
        alt_text: string;
      }>(
        `SELECT id, public_url, storage_driver, storage_key, mime_type, kind, filename, bytes, alt_text
         FROM media_assets
         WHERE workspace_id = $1 AND id = ANY($2::text[])`,
        [variant.workspace_id, allMediaIds]
      );
      for (const m of medRes.rows) {
        mediaById[m.id] = {
          id: m.id,
          // Made for this attempt, so a retry hours later does not hand out an expired link.
          publicUrl: await signedMediaUrl(
            { storageDriver: m.storage_driver, storageKey: m.storage_key, publicUrl: m.public_url },
            PLATFORM_LINK_SECONDS
          ),
          mimeType: m.mime_type,
          kind: m.kind,
          filename: m.filename,
          bytes: m.bytes,
          altText: m.alt_text,
        };
      }
    }

    // Check channel-level enabled AFTER_PUBLISH auto-plug if variant has no explicit firstComment
    let effectiveFirstComment = variant.first_comment;
    if (!effectiveFirstComment && getPostForm(channel.provider, variant.format).firstComment) {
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
      effectiveFirstComment = plugRes.rows[0]?.content ?? null;
      plugId = plugRes.rows[0]?.id;
    }

    result = await executor(channel.provider, channel.connection_mode, {
      externalAccountId: channel.external_account_id,
      username: channel.username,
      accessToken,
      metadata: channel.metadata ?? {},
      format: variant.format,
      items,
      mediaById,
      settings: variant.settings ?? {},
      firstComment: effectiveFirstComment,
      beforePublish: async () => {
        if (mayBeLive) return;
        const res = await db.query(
          `UPDATE post_variants
           SET publish_started_at = NOW(), lease_until = $3::timestamptz
           WHERE id = $1 AND lease_owner = $2 AND status = 'PUBLISHING' RETURNING id`,
          [variant.id, owner, new Date(Date.now() + LEASE_MS).toISOString()]
        );
        if (!res.rows[0]) throw new LeaseLostError();
        mayBeLive = true;
      },
    });
  } catch (err) {
    if (err instanceof LeaseLostError) return 'lost';
    if (err instanceof ReconnectRequiredError) return fail(err.message);
    if (err instanceof PermanentPublishError) return fail(err.message);
    if (err instanceof ProviderHttpError && err.loginRefused && channel.connection_mode === 'live') {
      if (attempt > 1 || !channel.refresh_token_enc || !getProviderAdapter(channel.provider).refreshToken) {
        console.error(`[scheduler] ${channel.provider} refused the login:`, err.message.slice(0, 300));
        return fail(await markReconnectRequired(db, channel));
      }
      // Revoked early, or its expiry was unknown. The next attempt renews it first.
      await db.query('UPDATE social_channels SET token_expires_at = NOW() WHERE id = $1', [channel.id]);
    }
    if (mayBeLive && !(err instanceof ProviderHttpError && err.refused)) {
      return fail(uncertainMessage(variant.provider, describe(err)));
    }
    return retryOrFail(err);
  }

  // From here the post is live. If even this cannot be saved, the row stays marked as started, so it is
  // later reported as uncertain and never sent again.
  try {
    await persist(() =>
      db.query(
        `UPDATE post_variants
         SET status = 'PUBLISHED',
             published_at = NOW(),
             external_post_id = $1,
             external_url = $2,
             first_comment_external_id = $3,
             lease_until = NULL,
             lease_owner = NULL,
             publish_started_at = NULL,
             last_error = $5,
             updated_at = NOW()
         WHERE id = $4 AND lease_owner = $6`,
        [
          result.externalPostId,
          result.externalUrl,
          result.firstCommentExternalId ?? null,
          variant.id,
          result.warning?.slice(0, 1000) ?? null,
          owner,
        ]
      )
    );
  } catch (err) {
    console.error(`[scheduler] ${variant.id} is live as ${result.externalPostId} but could not be saved:`, describe(err));
    return 'lost';
  }

  if (plugId) {
    await db
      .query(`UPDATE auto_plugs SET trigger_count = trigger_count + 1, last_triggered_at = NOW() WHERE id = $1`, [plugId])
      .catch((err) => console.error('[scheduler] plug count failed:', describe(err)));
  }
  await settlePost(db, variant.post_id, clock());
  await notify('post.published', { externalPostId: result.externalPostId, externalUrl: result.externalUrl });
  return 'published';

  async function retryOrFail(err: unknown): Promise<Outcome> {
    const delayMs = computeRetryDelayMs(attempt);
    if (delayMs === null) return fail(describe(err));
    const res = await db.query(
      `UPDATE post_variants
       SET status = 'QUEUED', next_attempt_at = $1::timestamptz, lease_until = NULL, lease_owner = NULL,
           publish_started_at = NULL, last_error = $2, updated_at = NOW()
       WHERE id = $3 AND lease_owner = $4 RETURNING id`,
      [new Date(clock().getTime() + delayMs).toISOString(), describe(err).slice(0, 1000), variant.id, owner]
    );
    return res.rows[0] ? 'retried' : 'lost';
  }
}

export async function processDueVariants(
  db: DbClient,
  options: {
    batchSize?: number;
    /** Fixed time for tests. Otherwise the real time at each step, since one upload can take many minutes. */
    now?: Date;
    executor?: PublishExecutor;
    skipWebhooks?: boolean;
    /** Only this post, so one person's Publish Now never waits for everybody else's uploads. */
    postId?: string;
    /** How many channels may publish at the same time. */
    concurrency?: number;
    shouldStop?: () => boolean;
    onActiveChange?: (change: 1 | -1) => void;
  } = {}
): Promise<{ claimed: number; published: number; retried: number; failed: number }> {
  const { batchSize = 10, now, executor = defaultPublishExecutor } = options;
  const clock = () => now ?? new Date();
  const stats = { claimed: 0, published: 0, retried: 0, failed: 0 };

  // Each lane claims a post only when it is ready to send it, so a crash affects nothing still waiting.
  const lane = async () => {
    while (stats.claimed < batchSize && !options.shouldStop?.()) {
      stats.claimed++;
      const claim = await claimNext(db, clock(), options.postId ?? null).catch((err) => {
        stats.claimed--;
        throw err;
      });
      if (!claim) {
        stats.claimed--;
        return;
      }
      options.onActiveChange?.(1);
      try {
        const outcome = await publishClaim(db, claim, { clock, executor, skipWebhooks: options.skipWebhooks });
        if (outcome !== 'lost') stats[outcome]++;
      } finally {
        options.onActiveChange?.(-1);
      }
    }
  };
  if (!options.postId) await settleForgotten(db, clock());
  const lanes = await Promise.allSettled(Array.from({ length: Math.max(1, options.concurrency ?? 1) }, lane));
  const broken = lanes.find((l) => l.status === 'rejected');
  if (broken) throw broken.reason;
  return stats;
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
  const work = processDueVariants(db, { batchSize: 50, postId, concurrency: 2 }).catch((err) => {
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
