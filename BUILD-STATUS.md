# Build & Verification Status

Last checked 25 December 2026. Findings and open gates: [RELEASE-READINESS.md](RELEASE-READINESS.md).

| Check | Result | Command |
| --- | --- | --- |
| Types | Pass | `npm run typecheck` |
| Unit tests | 52 of 52 | `npm test` |
| Integration tests, with PostgreSQL 16 | 48 of 48 | `TEST_DATABASE_URL=... npm run test:integration` |
| Browser tests | 15 of 15 | `npm run test:e2e:all` |
| Production build | Pass, no warnings | `npm run build` |
| Docker Compose at 512 MB per container | Pass | `docker compose up -d --build --wait` |
| Known vulnerabilities in dependencies | 0 | `npm audit` |

## Components

| Component | Status | Evidence |
| --- | --- | --- |
| Database, migrations, updating with existing drafts | Complete | `test/postgres.integration.ts` |
| Publishing worker: claims, retries, crashes, repeats | Complete | `test/publish-safety.integration.ts`, `test/postgres.integration.ts` |
| Uploads: large, interrupted, resumed | Complete | `test/media-upload.test.ts`, `test/security.integration.ts` |
| Backup and restore | Complete | `test/postgres.integration.ts`, and by hand with Docker |
| Teams, roles, separation between teams | Complete | `test/accounts.integration.ts`, `test/security.integration.ts` |
| Calendar, composer, channels, media, analytics, settings | Complete | `e2e/` |
| First comments and plugs | X and Instagram only, no delay | `FEATURE-PARITY.md` |
| Publishing on the nine platform connections | **Simulated only** | `test/publish-media.test.ts`, `test/publish-safety.integration.ts` |

## Verified on real accounts

Fill in from [docs/TEST-ACCOUNT-CHECKLIST.md](docs/TEST-ACCOUNT-CHECKLIST.md).

| Platform | Date | Result |
| --- | --- | --- |
| None yet | | |
