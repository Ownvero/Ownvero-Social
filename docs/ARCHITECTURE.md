# Architecture Overview — Ownvero Social

## 1. Deployment Modes
The platform runs from a single Next.js + PostgreSQL + Worker codebase in two primary modes:

1. **Hosted Multi-Tenant SaaS (Primary):**
   - Ownvero configures platform OAuth app credentials (`INSTAGRAM_STANDALONE_APP_ID`, `META_APP_ID`, `TIKTOK_CLIENT_KEY`, `YOUTUBE_CLIENT_ID`, `X_CLIENT_ID`, `LINKEDIN_CLIENT_ID`, `THREADS_APP_ID`) **once** on the server.
   - End users sign up, create workspaces, and connect Instagram/TikTok/YouTube/X/LinkedIn/Threads/Facebook with **1-click OAuth** — zero developer keys required on the customer side.
2. **Self-Hosted Docker Compose / Local Evaluation:**
   - Operators deploy the same containers (`web`, `worker`, `postgres`) on their own HTTPS domain, or run locally in `DEMO_MODE=true` using embedded PGlite with realistic seeded channels, posts, media, and analytics.

## 2. System Topology
```text
Browser / Public API Client
   │
   ▼
Next.js App Router (UI + /api/v1/* + /privacy + /data-deletion)
   ├── Auth & Workspace RBAC (scrypt + signed HttpOnly cookie + ovp_live_ API keys)
   ├── OAuth Orchestrator (PKCE S256, signed state nonces, callback token exchange)
   ├── AES-256-GCM Credential Vault (encrypts access_token & refresh_token at rest)
   ├── Media Storage Adapter (Local disk `.data/media` or S3-compatible bucket)
   └── PostgreSQL 16 (or embedded PGlite in local/test mode)
         ▲
         │ FOR UPDATE SKIP LOCKED
         ▼
Continuous Publisher Worker (`src/server/worker.ts`)
   ├── Proactive OAuth token refresher
   ├── SocialProvider Adapter Executor (Instagram Standalone, Meta Unified, TikTok, YouTube, X, LinkedIn, Threads, Facebook, Bluesky)
   ├── Auto-Plug / First-Comment Scheduler
   ├── Recurring / Evergreen Occurrence Spawner
   ├── Analytics Poller
   └── Signed Outbound Webhook Dispatcher (HMAC-SHA256)
```

## 3. Core Data Model (`migrations/001_initial.sql`)
- `users`, `sessions`, `workspaces`, `workspace_members`, `workspace_invites`
- `oauth_states` (short-lived PKCE verifier + nonce + workspace/user binding)
- `social_channels` (provider ID, external account ID, username, display name, avatar, encrypted tokens, token expiry, scopes, weekly posting slots JSONB, default signature, status)
- `media_assets` (workspace-scoped images/videos, storage key, MIME type, bytes, width/height/duration, folder, tags)
- `tags`, `signatures`
- `posts` (workspace-scoped logical post group, status: `DRAFT | IN_REVIEW | APPROVED | QUEUED | PUBLISHING | PUBLISHED | FAILED`, scheduled timestamp, repeat interval, approval metadata, global content, tags)
- `post_variants` (per-channel delivery record: channel ID, format `POST | REEL | STORY | SHORT | CAROUSEL | THREAD`, slides/items JSONB, media IDs, platform settings JSONB, first-comment/auto-plug config, delivery status, external post ID, permalink, retry count, error message, lease timestamp)
- `post_approvals` (audit trail of review decisions and comments)
- `auto_plugs` (reusable or post-linked follow-up comment/reply rules)
- `channel_analytics_daily` (daily snapshots per channel: followers, impressions, reach, engagements, likes, comments, shares, clicks)
- `api_keys` (SHA-256 hashed scoped API keys for `/api/v1/public/*`)
- `webhooks` & `webhook_deliveries` (HMAC-SHA256 signed event delivery log)
- `audit_logs` (security-relevant actions: auth, OAuth connect/disconnect, publish, approval, API key creation)

## 4. Instagram 1-Click Login Architecture
Both official Meta Instagram login paths are first-class providers:
1. **`instagram-standalone` (Default — Zero Facebook Page Required):**
   - Authorization URL: `https://www.instagram.com/oauth/authorize`
   - Scopes: `instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_insights`
   - Token exchange: `POST https://api.instagram.com/oauth/access_token` → exchange for 60-day long-lived token at `GET https://graph.instagram.com/access_token`
   - Publishing: `POST https://graph.instagram.com/v22.0/{ig_user_id}/media` → poll status for video/Reels → `POST https://graph.instagram.com/v22.0/{ig_user_id}/media_publish`
   - First comment: `POST https://graph.instagram.com/v22.0/{media_id}/comments`
2. **`instagram-unified` (Meta Unified Login / Facebook Login for Business):**
   - Authorization URL: `https://www.facebook.com/v22.0/dialog/oauth` (supports `config_id` for Unified Login or explicit scopes)
   - Account resolution: `GET https://graph.facebook.com/v22.0/me/accounts` / `/me/assigned_instagram_accounts`
   - Publishing & insights via `graph.facebook.com/v22.0/{ig_id}/*`

## 5. Security & Reliability Controls
- **No plaintext tokens in DB or logs:** `src/server/crypto.ts` uses AES-256-GCM with random 96-bit IVs and authenticated tags; `MASTER_KEY` validated on boot.
- **OAuth CSRF & PKCE:** Every OAuth start stores a cryptographically random `state` + `code_verifier` (S256) bound to `user_id` and `workspace_id` with a 10-minute TTL. The callback only accepts it from the same signed-in user, once.
- **Strict Tenant Isolation:** Every query validates workspace membership before reading or mutating any channel, post, media asset, API key, or webhook.
- **No Repeated Posts:** One worker at a time claims a due `post_variants` row (advisory lock, 5-minute renewed lease, `lease_owner`), and each account sends one post at a time. Every adapter calls `beforePublish` just before the request that can make a post public, which stores `publish_started_at`. If the outcome is unknown after that point (lost reply, 5xx, crash), the post becomes `FAILED` with a request to check the platform, and is never sent again automatically. Failures before that point, and clear refusals, are retried.
- **Media links:** a file opens for signed-in members of its team, or with a link signed with a key derived from `MASTER_KEY`. The worker makes a new link for each publishing attempt. With S3, links are presigned by the storage.
- **Storage limits:** `src/server/storage-quota.ts` sets space aside before the first byte (`media_uploads`), under a lock on the workspace row.
- **Access:** `src/server/access.ts` holds the setup code, `SIGNUP_MODE` and `LIVE_PLATFORMS`. `src/proxy.ts` sets the Content-Security-Policy.
- **Health:** `/api/v1/health/ready`, `/api/v1/health/worker` and the worker's own port; see `docs/SELF-HOSTING.md`.
