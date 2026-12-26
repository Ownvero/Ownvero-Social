#!/bin/sh
# Puts a backup made by backup.sh into an EMPTY database. Stop the web server and the worker first.
#
#   scripts/restore.sh <folder>       Docker Compose install
#   DATABASE_URL=postgres://... MEDIA_DIR=.data/media scripts/restore.sh <folder>
#
# Posts that were waiting and are now overdue are not sent, because they may have gone out after the backup
# was made. They are marked as failed with an explanation, so a person decides.
set -eu

from=${1:?Usage: scripts/restore.sh <backup folder>}
(cd "$from" && sha256sum -c SHA256SUMS >/dev/null) || {
  echo "[restore] the backup is damaged or incomplete. Nothing was changed." >&2
  exit 1
}

if [ -n "${DATABASE_URL:-}" ]; then
  sql() { psql --no-psqlrc --quiet --tuples-only --no-align -v ON_ERROR_STOP=1 "$DATABASE_URL"; }
  load() { pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$DATABASE_URL"; }
  unpack() { mkdir -p "${MEDIA_DIR:-.data/media}" && tar -C "${MEDIA_DIR:-.data/media}" -xf -; }
else
  if [ -n "$(docker compose ps -q --status running web worker)" ]; then
    echo "[restore] stop the app first: docker compose stop web worker" >&2
    exit 1
  fi
  docker compose up -d --wait postgres
  sql() { docker compose exec -T postgres sh -c 'psql --no-psqlrc --quiet --tuples-only --no-align -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" "$POSTGRES_DB"'; }
  load() { docker compose exec -T postgres sh -c 'pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; }
  unpack() { docker compose run --rm -T --no-deps web tar -C /app/.data/media -xf -; }
fi

if [ "$(echo "SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'" | sql)" != 0 ]; then
  echo "[restore] this database is not empty. Nothing was changed. Restore into a new, empty database." >&2
  exit 1
fi

load < "$from/database.dump"
echo "
  BEGIN;
  UPDATE post_variants SET status = 'FAILED', lease_until = NULL, updated_at = NOW(),
    last_error = 'This post was due when the server was restored from a backup, so it may already be live. Check the platform before you publish it again.'
  WHERE status = 'PUBLISHING'
     OR (status = 'QUEUED' AND COALESCE(next_attempt_at, scheduled_at, created_at) <= NOW());
  DELETE FROM sessions;
  DELETE FROM worker_heartbeats;
  COMMIT;" | sql
if [ -e "$from/media.tar" ]; then unpack < "$from/media.tar"; fi

held=$(echo "SELECT COUNT(*) FROM post_variants WHERE last_error LIKE 'This post was due when the server was restored%'" | sql)
echo "[restore] done. $held overdue post(s) are held back for you to check. Everyone has to sign in again."
echo "[restore] start the app with the same MASTER_KEY as before, then open /api/v1/health/ready."
