# Ownvero Social

Hosted multi-tenant SaaS and self-hostable social media publishing studio — built as an original clean-room Postiz alternative under Ownvero engineering, security, and design standards.

**1-Click User OAuth:** Configure your Meta/TikTok/YouTube/X/LinkedIn/Threads developer credentials **once** on your server, and end users connect Instagram (directly via Instagram Login — **no Facebook Page required**), TikTok, YouTube, X, LinkedIn, Threads, Facebook Pages, and Bluesky in one click with zero API keys on their end.

## Core Capabilities
- **1-Click OAuth Hub (9 Providers):** Instagram Direct Login (`instagram-standalone`), Instagram via Meta Unified Login (`instagram-unified`), TikTok, YouTube, X (Twitter), LinkedIn, Threads, Facebook Pages, and Bluesky (instant live ATProto login).
- **Visual Publishing Calendar:** Month & Queue/List views, drag-and-drop date rescheduling, status & channel filters, per-channel weekly queue slots, and recurring/evergreen posts (`WEEKLY`, `BIWEEKLY`, `MONTHLY`).
- **Multi-Channel Composer:** Write once globally, override per network, build X/Threads threads and Instagram/LinkedIn carousels, attach Media Library assets, insert reusable signatures & tags, attach first comments (X and Instagram), and verify live platform previews & limits before publishing.
- **Reliable Background Worker:** PostgreSQL `FOR UPDATE SKIP LOCKED` publishing queue with claims that no other worker can take over early, OAuth token refresh, bounded retries that never repeat a post that may already be live, first comments on X and Instagram, and HMAC-SHA256 signed webhooks.
- **Content Repurposing Studio:** Generate 4 hooks and channel-native drafts across all selected platforms from a single brief (works offline deterministically and upgrades automatically when `OPENAI_API_KEY` is configured).
- **Analytics & Insights:** 7d / 14d / 30d / 90d impressions, reach, engagements, follower deltas, per-channel breakdowns, and CSV export.
- **Agency & Team Workflows:** Multi-workspace switcher, RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`), invite links, and `IN_REVIEW -> APPROVED` post approval queue.
- **Public REST API & Meta App Review Compliance:** Scoped `ovp_live_...` API keys for `/api/v1/public/posts`, `/channels`, `/media`, plus hosted `/privacy`, `/data-deletion`, and `/terms` pages.

## Quick Local Evaluation (Zero Docker Required)
Runs immediately on embedded PostgreSQL (PGlite) with a seeded demo workspace:

```sh
npm install
npm run dev
```

Open **http://localhost:3000**.

## Production SaaS / Self-Hosted Docker Compose
```sh
cp .env.example .env
# Set POSTGRES_PASSWORD, MASTER_KEY (`openssl rand -hex 32`), SETUP_CODE (`openssl rand -hex 16`), DEMO_MODE=false, APP_ORIGIN=https://your-domain.com
# Add your operator OAuth keys once (see docs/providers-setup.md)
docker compose up -d --build --wait
```

Updates, health checks, backup and restore: [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

## Verification
```sh
npm run typecheck
npm test
npm run test:integration          # add TEST_DATABASE_URL=postgres://... to include the PostgreSQL tests
npm run build
npm run test:e2e:all              # starts its own servers; needs the build above
```

## Documentation
- [Release Readiness Report](RELEASE-READINESS.md)
- [Running it yourself: install, health, backup, restore](docs/SELF-HOSTING.md)
- [Staging on Render: deployment and rollback checklist](docs/STAGING.md)
- [Test-Account Publishing Checklist](docs/TEST-ACCOUNT-CHECKLIST.md)
- [Operator 1-Click OAuth Setup Guide (Instagram, Meta, TikTok, YouTube, X, LinkedIn, Threads)](docs/providers-setup.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Clean-Room Research & Reference Analysis](docs/RESEARCH.md)
- [Postiz Feature Parity Matrix](FEATURE-PARITY.md)
- [Build Status](BUILD-STATUS.md) · [Security Report](SECURITY-REPORT.md)
