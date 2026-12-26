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
9. **Private Network Protection (`src/server/net-guard.ts`):** Webhook and Bluesky server addresses typed by users must resolve to public addresses, redirects are not followed, and replies are not shown. For webhooks the address is checked at the moment of connecting. A receiver gets 5 seconds, and 500 bytes of its reply are read.
10. **Practice Channels:** Cannot be created in production, including through token import, unless `ALLOW_SANDBOX_CHANNELS=true`, as on staging.
11. **Error Messages:** Database errors go to the log only. Health checks return counts and fixed text.
12. **Dependencies:** Exact versions, base images pinned by digest, `npm audit` clean on 25 December 2026 after moving to zod 4.6.7 (GHSA-mrhx-c7xc-m3w5).

## Closed on 26 December 2026

Each was reproduced on `1117ae3` first. The tests are in `test/staging.integration.ts`, `test/postgres.integration.ts` and `e2e/staging.spec.ts`.

| Gap on `1117ae3` | Now |
| --- | --- |
| The first visitor to a new server became its operator | Needs `SETUP_CODE`. Two people signing up at once cannot both become operator |
| Anyone could sign up, with no way to prevent it | `SIGNUP_MODE=invite` |
| No storage limit | A limit per team that covers uploads still running, and at most 10 workspaces per person |
| Media opened for anyone with the address, and was cached for a year | Team members, or a signed link that expires. The S3 bucket can be private |
| A webhook saved with `http://` could be redirected to an internal server, and the reply was stored | Refused when connecting |
| A webhook reply without an end kept the worker busy and grew its memory by 580 MB in 12 seconds (not documented before) | Cut off |
| Changing `MASTER_KEY` lost every login | `MASTER_KEY_PREVIOUS` and `npm run rotate-key` |
| No Content-Security-Policy | One-time codes for scripts on every page; nothing at all may run from `/api` and media addresses |

## Known Gaps
- **No independent penetration test.** The tests above were written by the same hands as the code.
- **No second sign-in factor**, including for the operator.
- **Bluesky server addresses** are checked, then looked up again when called. They must use https, where the certificate check stops a redirect inside the network.
- **Anyone who has a signed link can open that one file** until it expires: two hours for platforms, one hour for API clients, five minutes for S3.
- **Styles** may be written inline (`style-src 'unsafe-inline'`), and pictures may come from any https address, because profile pictures do.
- **S3 was tested against a stand-in**, not a real bucket.
