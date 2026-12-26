# Release readiness, 25 December 2026

> **26 December: a staging candidate is ready for approval**, on top of `1117ae3`. It adds invitation-only access, a setup code for the first admin, storage limits and expiring media links. See [docs/STAGING.md](docs/STAGING.md) and [SECURITY-REPORT.md](SECURITY-REPORT.md). Nothing was deployed. The held-back production file has a blocking fault: its database would be created in the wrong region. The results below describe the sprint before it.

**Not ready for a public release. Ready for a staging server and approved test accounts.** The faults found in the publishing core, uploads and deployment are fixed and tested. What remains is outside the code: no post has gone to a real platform yet, and every platform except Bluesky still limits who can connect.

Based on `main` at `830ddde`. Nothing was merged, deployed or posted, and no real account was used.

## Results

| Check | `main` | This branch |
| --- | --- | --- |
| Types and production build | Pass | Pass |
| Unit tests | 47 of 47 | 52 of 52 |
| Integration tests | 8 of 8 | 48 of 48, including real PostgreSQL |
| Browser tests | 13 of 15; the other two needed test keys that were not set | 15 of 15, now with one command |
| Docker Compose | **The worker could not start** | Healthy at 512 MB per container |
| Known vulnerabilities | 1 high (zod) | 0 |

## Faults reproduced on `main` and fixed

| Fault | Before | Now |
| --- | --- | --- |
| Worker in Docker | Crashed at every start, so no scheduled post went out | Runs |
| Server stops right after sending a post | Posted twice | Never sent again; the person is asked to check |
| X accepts a post but the reply is lost | 5 attempts to post it | 1 |
| Something fails after publishing, such as a webhook | Posted 5 times | Once |
| Weekly post after 5 weeks offline | 6 copies at once | 1, then back to its usual day |
| Website, worker and migration start together | 12 of 18 starts crashed | They take turns |
| Database down at the first request | Broken until restarted | Recovers by itself |
| Reply to the last upload piece is lost | Upload had to start again | Finishes; a closed tab resumes too |
| TikTok with S3 storage | Would post publicly, although the app says inbox | Always the inbox |
| TikTok refuses a login renewal | Stored an empty login | Asks for a reconnect |
| One 300 MB request, not signed in | Memory rose from 438 to 1,654 MB | Refused at 1 MB |
| Bluesky server address set to an internal one | Showed internal data to the user | Refused |

Found by reading the code, fixed and tested:

- Someone could attach another person's social account to their own team through a shared login link.
- Two renewals at once could lock an X or TikTok account out.
- Instagram was sent PNG and oversized photos, and skipped missing ones without saying so.
- Facebook logins were given a made-up 60-day expiry.

The upload-memory fix is kept, and drafts, posts and sessions made by the old version were identical after the update.

## Limited memory

Real containers with a 512 MB limit, simulated platforms over real HTTP. The figures are the highest process memory seen.

| Load | Website | Worker | Both in one container |
| --- | --- | --- | --- |
| Upload 1,900 MB | 69 MB | | 80 MB |
| Three uploads at once | 85 MB | | 87 MB |
| Send 1,900 MB to YouTube and TikTok together | | 161 MB | 164 MB |
| Video to the six other platforms | | 141 MB | 179 MB |
| 48-megapixel photos shrunk and converted | | 232 MB | 260 MB |
| Publish Now, 1,900 MB | 101 MB | | 132 MB |

There were no out-of-memory stops or restarts. The database had no memory limit. Networks were local, so this shows memory use, not speed.

## Also checked in Docker

- Stopping the worker during a 1,900 MB send finished that post. Killing it before the post could go live sent it once, on the next attempt.
- Media was identical after all containers were removed and recreated.
- An 8 GB backup restored into an empty installation. A wrong `MASTER_KEY` was reported.
- With the database stopped, the website reported itself not ready, then recovered without a restart.

## Remaining gates: platforms

| Platform | Needed before customers can use it |
| --- | --- |
| All | A pass through [the test-account checklist](docs/TEST-ACCOUNT-CHECKLIST.md) on approved accounts |
| Instagram, Facebook, Threads | Meta business verification and App Review. Graph API v22.0 ends 20 May 2027 |
| TikTok | App review for Login Kit and `video.upload` |
| YouTube | Google verification. Until then: 100 test users, reconnecting every 7 days. A higher quota beyond about 100 uploads a day |
| X | A paid account and a spending limit |
| LinkedIn | Confirm who can connect. People reconnect every 60 days |
| Bluesky | The checklist only |

Limits and their sources are in [docs/providers-setup.md](docs/providers-setup.md). The documentation sites could not be opened from the work environment, so some facts come from search results and are marked **confirm** there.

## Remaining gates: hosting

1. **Staging on public HTTPS.** Instagram, Threads and Facebook fetch media from the server, which only a real address can prove.
2. **Alerting** on `/api/v1/health/worker`.
3. **Backups on a schedule**, stored elsewhere, with `MASTER_KEY` kept separately. The scripts exist; nothing runs them yet.
4. **Storage.** Limits per team now exist but are off unless `WORKSPACE_STORAGE_QUOTA_MB` is set. The 5 GB Render disk holds two or three of the largest videos. Decide on S3 or limits before opening sign-up. S3 was not tested against a real bucket.
5. **Render.** The new `render.yaml` (readiness check, clean stop, missing platform keys) is held back on the branch `claude/kind-mccarthy-m4ki0e`, because merging it can start a deployment. **It must be corrected first:** see the end of [docs/STAGING.md](docs/STAGING.md). New platform keys must be added by hand on an existing service.
6. **Docker build.** It was tested here with a local copy of the pinned Node image that adds this environment's certificate. Run one plain `docker compose build` before release.

## Known limits

- With several Facebook Pages or Instagram accounts, only the first one connects.
- Video length and shape are not checked before sending.
- A post marked "may already be live" needs a person to look. This is deliberate: a missing post is easier to repair than a duplicate.
- Delayed first comments, plugs triggered by likes, and short links do not work and are no longer listed as done.
- Remaining security gaps are listed in [SECURITY-REPORT.md](SECURITY-REPORT.md).
