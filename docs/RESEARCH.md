# Clean-Room Research & Reference Analysis

## Objective
Design and build **Ownvero Social** (`Ownvero/SOCIAL-PUBLISHING-PLATFORM`) — an original, multi-tenant hosted SaaS and self-hostable social media scheduling, publishing, media, and analytics platform delivering parity with Postiz while following Ownvero Social's architecture, design, security, and testing standards.

## Clean-Room Boundary
`gitroomhq/postiz-app` is licensed under AGPL-3.0. All analysis here is strictly **behavioral and product-level research** (feature inventory, user workflows, provider capability matrices, and public API ergonomics). **Zero source files, schemas, or UI assets are copied or derived from Postiz.** All code, migrations, provider adapters, worker loops, and UI components in this repository are original Ownvero implementations.

## Reverse-Engineered Postiz Product Surface
| Area | Postiz Capability | Ownvero Social Implementation Plan |
| --- | --- | --- |
| **Auth & Tenancy** | Email/password auth, multi-organization workspaces, team roles, invites | Real scrypt password auth, signed HttpOnly sessions, multi-workspace tenancy (`OWNER`/`ADMIN`/`EDITOR`/`VIEWER`), invite tokens, plus isolated `DEMO_MODE` for instant evaluation |
| **Instagram 1-Click Login** | Both `instagram-standalone` (Instagram Login, no Facebook Page) and `instagram` (Facebook/Meta Graph) | Both adapters implemented: **Instagram Standalone** (default 1-click creator login) + **Meta Unified Login** (agency/full Graph parity matching `CONVERSATIONAL-AUTOMATION-PLATFORM`) |
| **Core Social Providers** | Pluggable `SocialAbstract` interface across 30+ providers | Clean `SocialProvider` contract with real OAuth 2.0/PKCE + Graph/REST adapters for the Core 9: Instagram Standalone, Instagram Meta Unified, TikTok, YouTube, X, LinkedIn, Threads, Facebook Pages, Bluesky |
| **Calendar & Launches** | Month / Week / Day / List / Queue views, drag-and-drop rescheduling, posting time slots, tags | Full visual calendar with Month/Week/Queue/List modes, drag-and-drop rescheduling, per-channel weekly time slots, next-slot queue calculation, status & tag filters |
| **Multi-Platform Composer** | Global caption + per-channel overrides, threads, carousels, Reels/Shorts/Stories, signatures, live previews | Full composer with global/per-channel editor, multi-item thread/carousel builder, live platform-specific preview frames, real-time character & media validators, signatures, tags |
| **Auto-Plugs & Recurring** | Auto first-comment, engagement-triggered plugs, recurring/evergreen reposts | First-comment & engagement plug rules executed by worker after publish + repeat interval scheduling with idempotent occurrence spawning |
| **Media Library** | Upload, browse, reuse images & videos (local or S3) | Drag-and-drop media upload to local disk or S3-compatible storage with MIME/size validation, dimension/format checks, folders/tags, and Composer picker |
| **AI Content Studio** | AI writing, rewriting, thread splitting, repurposing | Multi-channel content repurposer, hook variations, thread splitter, and hashtag suggestions — works offline deterministically and upgrades with OpenAI/Anthropic/Gemini keys |
| **Analytics & Insights** | Per-channel & post metrics across 7/30/90d windows | Unified time-series analytics with delta comparisons, channel breakdowns, top-post leaderboards, and CSV export |
| **Approvals & Team Flow** | Draft / review / approval flow for agencies | Explicit `DRAFT → IN_REVIEW → APPROVED → QUEUED → PUBLISHING → PUBLISHED` workflow with reviewer notes |
| **Public REST API & Webhooks** | Scoped API keys (`/public/v1/integrations`, `/posts`, `/upload`) + webhooks | Versioned `/api/v1/public/*` endpoints authenticated via hashed `ovp_live_` API keys + HMAC-SHA256 signed outbound webhooks |
| **Meta App Review Readiness** | Hosted privacy & data deletion callbacks | First-class `/privacy`, `/data-deletion`, `/terms` pages + Operator OAuth Health Console with exact redirect URIs |

## Mandatory Engineering Foundations Applied
- **Ownvero Social Architecture & Design Standards** (`Ownvero/Design-System`, `Ownvero/Testing-System`, `Ownvero/CONVERSATIONAL-AUTOMATION-PLATFORM`):
  - PostgreSQL 16 with numbered raw SQL migrations and `FOR UPDATE SKIP LOCKED` job claiming (plus embedded PGlite fallback for zero-dependency local dev & automated integration tests).
  - Zod runtime validation at every trust boundary (API requests, OAuth callbacks, provider responses, webhook payloads).
  - Single icon library (`lucide-react`), no sparkle/magic-wand AI clichés, self-hosted fonts (`@fontsource-variable/inter`), accessible Radix primitives, high-contrast semantic OKLCH tokens.
  - Pure testable domain engines (`src/server/domain/`) separated from I/O edges.
- **Security & Reliability Standards** (OWASP ASVS 5.0, NIST SSDF, Google SRE, AWS Builders' Library, WCAG 2.2):
  - AES-256-GCM authenticated encryption at rest for all OAuth tokens and secrets.
  - PKCE (`S256`) + signed single-use OAuth state nonces to prevent CSRF and code interception.
  - Idempotent publishing queue with lease timeouts, bounded exponential backoff, and dead-letter visibility.
  - Strict tenant isolation on every SQL query (`workspace_id` scoped).
