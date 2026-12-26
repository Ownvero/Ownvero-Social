# Security & Reliability Report (OWASP ASVS 5.0 / NIST SSDF Alignment)

## Controls Implemented
1. **Encrypted Token Vault (`src/server/crypto.ts`):** All OAuth access tokens, refresh tokens, Bluesky app passwords, and webhook signing secrets are encrypted at rest with AES-256-GCM using random 96-bit IVs and authentication tags. Plaintext tokens are never returned by API endpoints.
2. **Password & API Key Hygiene:** User passwords use per-user salted `scrypt` (`N=16384, r=8, p=1`) verified with `crypto.timingSafeEqual`. Public REST API keys (`ovp_live_...`) are shown once on creation and stored exclusively as SHA-256 hashes.
3. **OAuth CSRF & PKCE Protection:** Every OAuth flow binds a cryptographically random `state` token and PKCE `S256` `code_verifier` to the authenticated `user_id` and `workspace_id` with a 10-minute expiration. The callback accepts it once, and only from the same signed-in user who still has editing rights, so nobody can attach another person's social account to their own team.
4. **Strict Multi-Tenant Isolation:** Every SQL query reading or mutating channels, posts, variants, media assets, analytics, auto-plugs, API keys, or webhooks scopes by the authenticated `workspace_id` and enforces workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
5. **Upload & Path Traversal Safety (`src/server/media.ts`):** Strict MIME allowlist, 2,000 MB per video in 4 MB chunks (constant memory), 50 MB and 100 megapixels per photo, sanitized filenames, and regex-validated storage keys preventing directory traversal on `/api/v1/media/file/[key]`.
6. **HTTP Security Headers (`next.config.mjs`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and restrictive `Permissions-Policy`.
7. **No Repeated Posts (`src/server/scheduler.ts`):** Exclusive claims with a renewed 5-minute lease, one post at a time per account, and a marker saved just before a post can go live. An unknown outcome after that marker is reported, never retried.
8. **Request Size (`src/server/http.ts`):** JSON bodies are cut off at 1 MB while being read, before sign-in. Before this, one unauthenticated 300 MB request raised the server's memory from 438 MB to 1,654 MB.
9. **Private Network Protection (`src/server/net-guard.ts`):** Webhook and Bluesky server addresses typed by users must resolve to public addresses, redirects are not followed, and replies are not shown.
10. **Practice Channels:** Cannot be created in production, including through token import.
11. **Error Messages:** Database errors go to the log only. Health checks return counts and fixed text.
12. **Dependencies:** Exact versions, base images pinned by digest, `npm audit` clean on 25 December 2026 after moving to zod 4.6.7 (GHSA-mrhx-c7xc-m3w5).

## Known Gaps
- **Webhooks saved earlier with `http://`:** the address is checked and then looked up again when called, so a hostile DNS server could still redirect that one request inside the network. New webhooks must use https, where the certificate check stops this.
- **No storage quota per team.** One team can fill the media disk.
- **Media links are public** to anyone who has the unguessable address, because platforms must be able to download the files.
- **`MASTER_KEY` cannot be rotated** without reconnecting every channel.
- **No Content-Security-Policy header** and no independent penetration test.
