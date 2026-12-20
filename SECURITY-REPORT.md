# Security & Reliability Report (OWASP ASVS 5.0 / NIST SSDF Alignment)

## Controls Implemented
1. **Encrypted Token Vault (`src/server/crypto.ts`):** All OAuth access tokens, refresh tokens, Bluesky app passwords, and webhook signing secrets are encrypted at rest with AES-256-GCM using random 96-bit IVs and authentication tags. Plaintext tokens are never returned by API endpoints.
2. **Password & API Key Hygiene:** User passwords use per-user salted `scrypt` (`N=16384, r=8, p=1`) verified with `crypto.timingSafeEqual`. Public REST API keys (`ovp_live_...`) are shown once on creation and stored exclusively as SHA-256 hashes.
3. **OAuth CSRF & PKCE Protection:** Every OAuth flow binds a cryptographically random `state` token and PKCE `S256` `code_verifier` to the authenticated `user_id` and `workspace_id` with a 10-minute expiration and single-use consumption (`consumed_at`).
4. **Strict Multi-Tenant Isolation:** Every SQL query reading or mutating channels, posts, variants, media assets, analytics, auto-plugs, API keys, or webhooks scopes by the authenticated `workspace_id` and enforces workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
5. **Upload & Path Traversal Safety (`src/server/media.ts`):** Strict MIME allowlist, 100 MB cap, sanitized filenames, and regex-validated storage keys preventing directory traversal on `/api/v1/media/file/[key]`.
6. **HTTP Security Headers (`next.config.mjs`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and restrictive `Permissions-Policy`.
7. **Idempotent Publishing Queue (`src/server/scheduler.ts`):** `FOR UPDATE SKIP LOCKED` claiming with 5-minute lease timeouts and bounded exponential backoff prevents duplicate publishing across concurrent workers.
