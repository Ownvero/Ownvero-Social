#!/bin/sh
# Saves the database and the uploaded media. The app can keep running.
#
#   scripts/backup.sh [folder]        Docker Compose install (run it next to compose.yaml)
#   DATABASE_URL=postgres://... MEDIA_DIR=.data/media scripts/backup.sh [folder]
#                                     any other PostgreSQL install; needs pg_dump of the same major version or newer
#
# MASTER_KEY is not in the backup, on purpose: the database is useless to a thief without it.
# Keep it somewhere else. Without it every channel has to be connected again.
set -eu
umask 077

out=${1:-backups/$(date -u +%Y%m%dT%H%M%SZ)}
if [ -e "$out/database.dump" ]; then
  echo "[backup] $out already holds a backup. Choose another folder." >&2
  exit 1
fi
mkdir -p "$out"

# The database goes first: a file uploaded in between is then an extra file, never a missing one.
if [ -n "${DATABASE_URL:-}" ]; then
  pg_dump --format=custom --no-owner --no-privileges --file="$out/database.dump" "$DATABASE_URL"
  if [ -d "${MEDIA_DIR:-.data/media}" ]; then
    tar -C "${MEDIA_DIR:-.data/media}" --exclude='*.part' -cf "$out/media.tar" .
  fi
else
  docker compose exec -T postgres sh -c \
    'pg_dump --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$out/database.dump"
  docker compose exec -T web tar -C /app/.data/media --exclude='*.part' -cf - . > "$out/media.tar"
fi

(cd "$out" && sha256sum ./*.dump ./*.tar > SHA256SUMS 2>/dev/null || sha256sum ./*.dump > SHA256SUMS)
echo "[backup] saved to $out"
if [ ! -e "$out/media.tar" ]; then
  echo "[backup] no local media folder was found. That is right only if the media is in S3 storage."
fi
