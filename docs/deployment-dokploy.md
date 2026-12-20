# Deploying on Dokploy

1. **Create a Compose project** in Dokploy pointing to this repository (`docker-compose.yml`).
2. **Environment**: copy `.env.example` into Dokploy's Environment tab and fill:
   `APP_URL` (https), `POSTGRES_PASSWORD`, `AUTH_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`,
   `STORAGE_PROVIDER=local`, `SFTP_ALLOWED_HOSTS`
   (and optionally `SFTP_ALLOWED_PORTS` with the partner-confirmed port).
   Generate secrets with `openssl rand -base64 32`. Store `CREDENTIAL_ENCRYPTION_KEY`
   separately as well (password manager) — it is required to decrypt SFTP credentials after a restore.
3. **Domain**: in Dokploy → Domains, attach the domain to service `ocean-web`, port `3000`,
   HTTPS via Let's Encrypt. Attach `ocean-web` to Dokploy's proxy network (`dokploy-network`)
   — set `WEB_NETWORK=dokploy-network` and mark it external if your Dokploy version requires it.
   Do not add domains for postgres/redis.
4. **Deploy**. The `migrate` service runs `prisma migrate deploy` + idempotent reference data
   once per deployment; `ocean-web` and `ocean-worker` start only after it succeeds.
   Containers never seed business data or reset the database on restart.
5. **First administrator** (once):
   ```bash
   docker compose run --rm -e OCEAN_ADMIN_EMAIL=you@example.com -e OCEAN_ORG_NAME="Lost Label" \
     -e OCEAN_ORG_SLUG=lost-label migrate npx tsx scripts/bootstrap-admin.ts
   ```
   The password is prompted interactively (or read from `OCEAN_ADMIN_PASSWORD_FILE`). The
   command refuses to run if a Super Administrator exists.
6. **Partner setup** (Settings):
   * SFTP configuration → create the Zvonko connection (host/user/root prefilled, **enter the
     partner-confirmed port**), choose the auth method, upload the key file (any name, e.g. `.dat`)
     and/or password → *Test connection* → compare the shown fingerprint with the one supplied by
     the partner → *Verify host key*.
   * Partner rules → confirm each rule when Zvonko confirms it.
7. **Health checks**: web `GET /api/health`, worker `:3100/health` (both used by Docker).

Resource limits, restart policies and graceful shutdown (tini, `stop_grace_period`) are set in
the compose file. All images run as the non-root `node` user.

Back up the shared ocean_storage volume alongside PostgreSQL. Local storage uses
/data/storage on the same Docker host for web and worker. For external S3 set
STORAGE_PROVIDER=s3 and supply S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY
and S3_SECRET_KEY. Switching providers does not transfer existing files.
