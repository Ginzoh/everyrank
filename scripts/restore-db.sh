#!/usr/bin/env bash
set -euo pipefail
umask 077

CONTAINER_NAME="${CONTAINER_NAME:-everyrank}"
ARCHIVE="${1:-}"
if [[ $# -ne 1 || "$ARCHIVE" != *.tar.gz || ! -f "$ARCHIVE" ]]; then
  echo 'Usage: bash scripts/restore-db.sh BACKUP.tar.gz' >&2
  exit 1
fi

STAGING="$(mktemp -d)"
trap 'rm -rf -- "$STAGING"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if ! tar -tvzf "$ARCHIVE" | awk 'substr($0, 1, 1) !~ /^[-d]$/ { invalid = 1 } END { exit invalid }'; then
  echo 'Expected a readable backup archive containing only regular files and directories' >&2
  exit 1
fi
tar --extract --gzip --file="$ARCHIVE" --directory="$STAGING" --no-same-owner --no-same-permissions
if [[ ! -f "$STAGING/everyrank.db" || ! -s "$STAGING/everyrank.db" ]]; then
  echo 'Backup must contain a non-empty everyrank.db at its root' >&2
  exit 1
fi
mkdir -p -- "$STAGING/uploads"
if [[ -e "$STAGING/.result-secret" && ! -f "$STAGING/.result-secret" ]]; then
  echo 'Expected .result-secret to be a regular file' >&2
  exit 1
fi

# Compose can prefix the everyrank_data volume with the project name.
VOLUME="$(docker inspect --type container --format \
  '{{range .Mounts}}{{if and (eq .Destination "/app/data") (eq .Type "volume")}}{{.Name}}{{end}}{{end}}' "$CONTAINER_NAME")"
if [[ -z "$VOLUME" ]]; then
  echo "No named volume mounted at /app/data on $CONTAINER_NAME" >&2
  exit 1
fi
docker volume inspect "$VOLUME" >/dev/null
if ! docker image inspect node:22-slim >/dev/null 2>&1; then
  docker pull node:22-slim
fi

docker stop "$CONTAINER_NAME"
if ! docker run --rm --user 0:0 \
  --mount "type=volume,source=$VOLUME,target=/app/data" \
  --mount "type=bind,source=$STAGING,target=/backup,readonly" \
  node:22-slim sh -eu -c '
    pending=$(mktemp -d /app/data/.restore.XXXXXXXX)
    trap '\''rm -rf -- "$pending"'\'' EXIT
    cp /backup/everyrank.db "$pending/everyrank.db"
    chmod 600 "$pending/everyrank.db"
    cp -R /backup/uploads "$pending/uploads"
    if [ -f /backup/.result-secret ]; then
      cp /backup/.result-secret "$pending/.result-secret"
      chmod 600 "$pending/.result-secret"
    fi
    rm -f -- /app/data/everyrank.db-wal /app/data/everyrank.db-shm
    rm -rf -- /app/data/uploads
    mv -T -- "$pending/everyrank.db" /app/data/everyrank.db
    mv -T -- "$pending/uploads" /app/data/uploads
    if [ -f "$pending/.result-secret" ]; then
      mv -T -- "$pending/.result-secret" /app/data/.result-secret
    fi
    chown -R 1001:1001 /app/data
  '; then
  echo "Restore failed. $CONTAINER_NAME remains stopped so you can retry the restore." >&2
  exit 1
fi
docker start "$CONTAINER_NAME"
echo "Restored $ARCHIVE to $VOLUME"
