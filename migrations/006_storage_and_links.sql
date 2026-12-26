-- Storage limits per team, and looking a file up by its name when its link is opened.
-- Only adds to the schema: existing files, drafts and older app versions are unaffected.

-- NULL: the server-wide WORKSPACE_STORAGE_QUOTA_MB applies.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS storage_quota_bytes BIGINT CHECK (storage_quota_bytes >= 0);

-- Space set aside for uploads that are still running.
CREATE TABLE IF NOT EXISTS media_uploads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  total_bytes BIGINT NOT NULL CHECK (total_bytes > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_media_uploads_workspace ON media_uploads(workspace_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_storage_key ON media_assets(storage_key);
