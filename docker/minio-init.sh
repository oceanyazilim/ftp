#!/bin/sh
# Idempotent MinIO setup: private bucket + least-privilege application user.
set -eu
mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mc mb --ignore-existing "local/$S3_BUCKET"
mc anonymous set none "local/$S3_BUCKET"
cat > /tmp/ocean-policy.json <<POLICY
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject","s3:ListBucket"],"Resource":["arn:aws:s3:::$S3_BUCKET","arn:aws:s3:::$S3_BUCKET/*"]}]}
POLICY
mc admin policy create local ocean-app /tmp/ocean-policy.json 2>/dev/null || true
mc admin user add local "$S3_ACCESS_KEY" "$S3_SECRET_KEY" 2>/dev/null || true
mc admin policy attach local ocean-app --user "$S3_ACCESS_KEY" 2>/dev/null || true
echo "MinIO bucket '$S3_BUCKET' ready (private)."
