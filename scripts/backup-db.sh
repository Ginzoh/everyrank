#!/usr/bin/env bash
set -euo pipefail
umask 077

CONTAINER_NAME="${CONTAINER_NAME:-everyrank}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/everyrank}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

if [[ ! "$RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  echo 'RETENTION_DAYS must be a non-negative integer' >&2
  exit 1
fi

mkdir -p -- "$BACKUP_DIR"
STAGING="$(mktemp -d "$BACKUP_DIR/.everyrank-backup.XXXXXXXX")"
TMP_IN_CONTAINER="/tmp/everyrank-snapshot-${STAGING##*.}.db"
cleanup() {
  docker exec "$CONTAINER_NAME" rm -f -- "$TMP_IN_CONTAINER" >/dev/null 2>&1 || true
  rm -rf -- "$STAGING"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$BACKUP_DIR/everyrank-${TIMESTAMP}.tar.gz"
docker exec "$CONTAINER_NAME" node /app/scripts/snapshot-db.mjs "$TMP_IN_CONTAINER"
docker cp "$CONTAINER_NAME:$TMP_IN_CONTAINER" "$STAGING/everyrank.db"

entries=(everyrank.db)
optional_entries="$(docker exec "$CONTAINER_NAME" sh -c '
  if [ -d /app/data/uploads ]; then printf "%s\n" uploads; fi
  if [ -f /app/data/.result-secret ]; then printf "%s\n" .result-secret; fi
')"
while IFS= read -r entry; do
  if [[ -z "$entry" ]]; then continue; fi
  docker cp "$CONTAINER_NAME:/app/data/$entry" "$STAGING/$entry"
  entries+=("$entry")
done <<< "$optional_entries"

tar -czf "$STAGING/archive.tar.gz" -C "$STAGING" "${entries[@]}"
chmod 600 "$STAGING/archive.tar.gz"
ln -T -- "$STAGING/archive.tar.gz" "$ARCHIVE"
echo "Backup written to $ARCHIVE"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'everyrank-*.tar.gz' \
  ! -name "${ARCHIVE##*/}" ! -newermt "$RETENTION_DAYS days ago" -delete

if [[ -n "$RCLONE_REMOTE" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$ARCHIVE" "$RCLONE_REMOTE"
  else
    echo 'rclone is unavailable, so the backup is only stored locally' >&2
  fi
fi
