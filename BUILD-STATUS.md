# Build & Verification Status

| Component | Status | Verification Evidence |
| --- | --- | --- |
| PostgreSQL 16 + PGlite Dual DB & Checksummed Migrations | Complete | `test/platform.integration.ts` |
| AES-256-GCM Credential Vault & scrypt Auth | Complete | `test/domain.test.ts` |
| Multi-Tenant Workspaces, RBAC & Team Invites | Complete | `test/platform.integration.ts` |
| 9 Social Providers (Instagram Standalone + Unified, TikTok, YouTube, X, LinkedIn, Threads, Facebook, Bluesky) | Photos and videos are built for all nine (TikTok: video only). The X, LinkedIn, Threads, Facebook and Bluesky media paths are tested against simulated platform replies, not yet on real accounts. | `src/server/providers/*`, `test/domain.test.ts` |
| `SKIP LOCKED` Publisher Worker, Retries, Auto-Plugs & Recurring Posts | Complete | `test/platform.integration.ts` |
| Calendar (Month/Queue + Drag-Drop), Composer + Live Previews, Channels Hub, Media Library, Content Studio, Analytics, Plugs & Settings | Complete | `e2e/studio.spec.ts` + live browser verification |
| Public REST API (`/api/v1/public/*`) & HMAC-SHA256 Webhooks | Complete | `src/app/api/v1/public/*`, `src/server/webhooks.ts` |
| Meta App Review Legal Routes (`/privacy`, `/data-deletion`, `/terms`) | Complete | `e2e/studio.spec.ts` |
