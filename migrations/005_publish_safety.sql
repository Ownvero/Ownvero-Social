-- Who is publishing a post, whether it has reached the point where it may be live, and worker health.
-- Only adds columns: existing posts, drafts and older app versions are unaffected.

ALTER TABLE post_variants ADD COLUMN IF NOT EXISTS lease_owner TEXT;
-- Set just before the request that makes the post public. If the worker dies after this, the post may
-- be live, so it must never be sent again automatically.
ALTER TABLE post_variants ADD COLUMN IF NOT EXISTS publish_started_at TIMESTAMPTZ;

ALTER TABLE worker_heartbeats ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE worker_heartbeats ADD COLUMN IF NOT EXISTS last_tick_at TIMESTAMPTZ;
ALTER TABLE worker_heartbeats ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ;
ALTER TABLE worker_heartbeats ADD COLUMN IF NOT EXISTS active_jobs INTEGER NOT NULL DEFAULT 0;

-- Facebook Page tokens do not expire, but earlier versions stored a made-up 60-day limit that would have
-- asked for a needless reconnect. A token that really stopped working is still noticed when Facebook refuses it.
UPDATE social_channels SET token_expires_at = NULL
WHERE provider = 'facebook' AND connection_mode = 'live' AND refresh_token_enc IS NULL;
