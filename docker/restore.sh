#!/bin/sh
# Restore a backup created by backup.sh into an EMPTY stack, then run the asset check
# in Settings → Storage → "Check asset references".
set -eu
IN=${1:?usage: restore.sh <backup-folder>}
( cd "$IN" && sha256sum -c SHA256SUMS )
docker compose up -d postgres redis minio
docker compose run --rm minio-init
docker compose exec -T postgres pg_restore -U "${POSTGRES_USER:-ocean}" -d "${POSTGRES_DB:-ocean_delivery}" --clean --if-exists < "$IN/database.dump"
if [ "${STORAGE_PROVIDER:-s3}" = "s3" ]; then
  docker compose run --rm --entrypoint sh -v "$(pwd)/$IN:/backup:ro" minio-init -c \
    'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc mirror --quiet /backup/storage "local/$S3_BUCKET"'
else
  docker compose run --rm --entrypoint sh -v "$(pwd)/$IN:/backup:ro" ocean-worker -c 'cp -a /backup/storage/. /data/storage/'
fi
docker compose up -d
echo "Restored. Verify the CREDENTIAL_ENCRYPTION_KEY matches the one used when the backup was made."
