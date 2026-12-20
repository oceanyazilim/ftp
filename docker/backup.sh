#!/bin/sh
# Ocean Delivery backup: PostgreSQL dump + object storage, into one timestamped folder.
# Credentials are stored ENCRYPTED in PostgreSQL; the encryption master key is NOT part
# of this backup and must be stored separately (password manager / secret store).
set -eu
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT=${BACKUP_DIR:-./backups}/$STAMP
mkdir -p "$OUT"
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-ocean}" -d "${POSTGRES_DB:-ocean_delivery}" -Fc > "$OUT/database.dump"
if [ "${STORAGE_PROVIDER:-s3}" = "s3" ]; then
  docker compose run --rm --entrypoint sh -v "$(pwd)/$OUT:/backup" minio-init -c \
    'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc mirror --quiet "local/$S3_BUCKET" /backup/storage'
else
  docker compose run --rm --entrypoint sh -v "$(pwd)/$OUT:/backup" ocean-worker -c 'cp -a /data/storage /backup/storage'
fi
( cd "$OUT" && find . -type f -exec sha256sum {} \; > SHA256SUMS )
echo "Backup written to $OUT"
