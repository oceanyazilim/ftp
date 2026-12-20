# Operations: security, backup, restore

## Security model (summary)

* Argon2id password hashes (m=19 MiB, t=2), password policy, login rate limiting per email and
  IP, account lockout, generic sign-in errors, server-side session registry with revocation.
* No public registration: invitations (one-time, 7-day links, no automatic email) or admin-created users.
* CSRF: SameSite=Lax + same-origin check + custom header on every mutation.
* CSP with nonce, `frame-ancestors 'none'`, HSTS, nosniff; no external fonts/CDNs/telemetry.
* Credentials: AES-256-GCM, random 96-bit nonce, record/field bound as AAD, key versioning and
  rotation (`CREDENTIAL_ENCRYPTION_KEYS`). Never returned by any API (only “Configured”),
  never logged (redaction), never in Excel/manifest/audit records. Missing key ⇒ storage refused.
* SFTP: host key verification mandatory; unknown key ⇒ no authentication attempt; changed key ⇒
  stop. Outbound targets limited to `SFTP_ALLOWED_HOSTS`; private, loopback, link-local
  (cloud metadata) and reserved addresses refused after DNS resolution (the checked IP is dialled).
* Audit log append-only (DB trigger), retention via `ocean_audit_retention(days)` (≥ 30 days).

## Backup

```bash
POSTGRES_USER=ocean POSTGRES_DB=ocean_delivery sh docker/backup.sh
```
Creates `backups/<timestamp>/database.dump` (pg_dump custom format), `storage/` (MinIO mirror
or local volume copy) and `SHA256SUMS`. Credentials inside the dump are encrypted; the master key
is not included — keep it in a separate secret store.

## Restore

```bash
sh docker/restore.sh backups/<timestamp>
```
Verifies checksums, restores PostgreSQL and storage, starts the stack. Then open
*Settings → Storage → Check asset references* to list missing files. Restore must use the same
`CREDENTIAL_ENCRYPTION_KEY` (or include the old key in `CREDENTIAL_ENCRYPTION_KEYS`).
Test restores regularly on a separate host.

## Rotating the credential key

1. Add the current key as `CREDENTIAL_ENCRYPTION_KEYS=1:<old>`; set the new key in
   `CREDENTIAL_ENCRYPTION_KEY` with `CREDENTIAL_ENCRYPTION_KEY_VERSION=2`; redeploy.
2. Re-save each SFTP connection's secrets (or run a rotation script using `rotateSecret`).
3. Remove the old key once no envelope uses version 1.
