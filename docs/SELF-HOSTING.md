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
| `DEMO_MODE` | `false` |
| `APP_ORIGIN` | Your public address, for example `https://social.example.com` |

```sh
docker compose up -d --build --wait
```

The first account to sign up runs the app and sees the platform setup. Add the platform keys as described in [providers-setup.md](providers-setup.md).

**Coming from an older version:** the database password used to have a default. If you never set one, put `POSTGRES_PASSWORD=ownvero_dev_change_me` in `.env`, because the existing database still uses it.

## What a build contains

The Node and PostgreSQL images are pinned by digest, and direct dependencies by exact version; `package-lock.json` pins and checks the rest. To move to a newer base image, change its version and digest together in `Dockerfile` or `compose.yaml`.

## Size and limits

The website and the worker each run within 512 MB (`WEB_MEMORY`, `WORKER_MEMORY`). Measured results are in [RELEASE-READINESS.md](../RELEASE-READINESS.md). Uploads are limited to 2,000 MB per video and 50 MB per photo. There is no storage limit per team yet, so watch the free disk space, or use S3 storage.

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
