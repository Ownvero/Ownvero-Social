-- Latest numbers for each published post. NULL means the platform does not report that number.

CREATE TABLE IF NOT EXISTS post_metrics (
  variant_id TEXT PRIMARY KEY REFERENCES post_variants(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  views BIGINT,
  likes BIGINT,
  comments BIGINT,
  shares BIGINT,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_post_metrics_workspace ON post_metrics(workspace_id);
