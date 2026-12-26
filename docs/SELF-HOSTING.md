# Running Ownvero Social on your own server or on Ownvero Cloud

## Install

You need Docker with Compose, a domain name, and a reverse proxy that provides HTTPS (Caddy, nginx or similar) in front of port 3000. Instagram, Threads and Facebook download media from your address, so it has to be reachable from the internet.

```sh
cp .env.example .env
```

In `.env`, set:

| Setting | Value |
| --- | --- |
| `POSTGRES_PASSWORD` | Output of `openssl rand -hex 24` |
| `MASTER_KEY` | Output of `openssl rand -hex 32`. Store a copy somewhere else as well. |
| `SETUP_CODE` | Output of `openssl rand -hex 16`. Needed once, for the first account. |
| `SIGNUP_MODE` | `invite` for invited people only, `open` for anyone |
| `WORKSPACE_STORAGE_QUOTA_MB` | Storage for each team in MB. Empty means no limit. |
| `DEMO_MODE` | `false` |
| `APP_ORIGIN` | Your public address, for example `https://social.example.com` |

```sh
docker compose up -d --build --wait
```

Open `/login` and enter the setup code. This first account runs the app and sees the platform setup. Add the platform keys as described in [providers-setup.md](providers-setup.md).

**Coming from an older version:** the database password used to have a default. If you never set one, put `POSTGRES_PASSWORD=ownvero_dev_change_me` in `.env`, because the existing database still uses it.

## What a build contains

The Node and PostgreSQL images are pinned by digest, and direct dependencies by exact version; `package-lock.json` pins and checks the rest. To move to a newer base image, change its version and digest together in `Dockerfile` or `compose.yaml`.

## Size and limits

The website and the worker each run within 512 MB (`WEB_MEMORY`, `WORKER_MEMORY`). Measured results are in [RELEASE-READINESS.md](../RELEASE-READINESS.md). Uploads are limited to 2,000 MB per video and 50 MB per photo. `WORKSPACE_STORAGE_QUOTA_MB` limits each team, including uploads that are still running. Uploads also stop while less than 256 MB of disk is free. Teams share the disk, so their limits together should fit on it. To see what each team uses:

```sh
docker compose exec web npm run storage-quota
```

To give one team its own limit, here 5,000 MB:

```sh
docker compose exec web npm run storage-quota -- <workspace id> 5000
```

## Who can open media

Members of the team, while signed in. Platforms get a signed link for each attempt, which works for two hours. API clients get one that works for an hour (`public_url_expires_at`); do not store it, ask for the list again.

With S3 storage the bucket can and should be private. The key needs `PutObject`, `GetObject` and `DeleteObject`. For the media editor, allow `GET` from your `APP_ORIGIN` in the bucket's CORS rules. `S3_PUBLIC_BASE_URL` is no longer used for links; it only matters if you go back to an older version.

Set your proxy's request body limit to at least 5 MB. Files are sent in 4 MB pieces, so it does not need to fit a whole video.

## Health checks

| Address | Meaning | On failure (503) |
| --- | --- | --- |
| `/api/v1/health/ready` | Database, migrations, `MASTER_KEY` and media storage work | Send no traffic here |
| `/api/v1/health/worker` | Posts are going out: a worker reported in the last 90 seconds, nothing is more than 15 minutes late, nothing was left unfinished | Alert a person |
| `/api/v1/health` | The website can reach its database | Restart |
| Port `WORKER_HEALTH_PORT` in the worker | This one worker reaches the database and is still looking for posts | Restart the worker |

Point an outside monitor at `/api/v1/health/worker`. Docker marks an unhealthy container but does not restart it by itself. The checks show no secrets or customer data, only counts.

## Stopping and updating

```sh
scripts/backup.sh
```

```sh
git pull
```

```sh
docker compose up -d --build --wait
```

Migrations run first, one at a time, even when several containers start together. The worker finishes the post it is sending, for up to two minutes. If it is cut off after the post may have gone live, the post is marked as failed with a request to check the platform. It is never sent again automatically.

Migration 005 only adds columns and clears a made-up expiry date on Facebook logins, so the previous version still runs on the updated database.

Migration 006 only adds things as well. After going back to a version before it, media addresses are public again, and storage limits and `SIGNUP_MODE` have no effect.

## Changing `MASTER_KEY`

Take a backup first. Then put the current key in `MASTER_KEY_PREVIOUS`, a new one in `MASTER_KEY`, and restart. Both work now. Next, move the saved logins to the new key:

```sh
docker compose exec web npm run rotate-key
```

It changes everything or nothing, and names any login that neither key can read. Afterwards, empty `MASTER_KEY_PREVIOUS` and restart. Keep the old key as long as you keep backups made with it. Links to media that were already given out stop working when the old key is removed.

## Backup and restore

`scripts/backup.sh` saves the database and local media to `backups/<time>` while the app runs. Media in S3 is not included; use your provider's versioning. `MASTER_KEY` is left out on purpose: keep it elsewhere, because a backup is of little use without it.

To restore into a new, empty installation with the same `MASTER_KEY`:

```sh
scripts/restore.sh backups/20260101T000000Z
```

```sh
docker compose up -d --wait
```

The script refuses a damaged backup or a database that is not empty. After a restore:

- Posts that were waiting and are now overdue are held back as failed, because they may have gone out after the backup was made.
- Everyone has to sign in again.
- X and TikTok replace their refresh keys at every renewal, so those channels may need to be reconnected.
- `/api/v1/health/ready` reports a wrong `MASTER_KEY`.

For a managed database, set `DATABASE_URL` and `MEDIA_DIR` for the same scripts. With the embedded database, stop the app and copy the `.data` folder.

## Other networks

Webhooks and Bluesky servers on private addresses are refused, so that people who sign up cannot reach your internal network. If only people you trust use the server, `ALLOW_PRIVATE_NETWORK_URLS=true` permits them.
