-- When the numbers for a channel's posts were last read in the background.

ALTER TABLE social_channels ADD COLUMN IF NOT EXISTS stats_checked_at TIMESTAMPTZ;
