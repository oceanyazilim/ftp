# Architecture

## Request path

Browser → Next.js (App Router). `middleware.ts` sets a per-request CSP nonce and redirects
requests without a session cookie. Every page calls `requirePage(permission)` and every API
route is wrapped by `route()` (`apps/web/lib/server/api.ts`):

1. session from the Auth.js JWT cookie → **session id validated in PostgreSQL** (revocation, idle timeout)
2. organization scope resolved server-side (`resolveUserContext`) — a client-supplied organization id is never trusted
3. permission check (granular permissions; role definitions are data)
4. mutations: same-origin check + `x-ocean-csrf` header (SameSite=Lax cookies)
5. Zod body validation, standard error body `{ error: { code, message, requestId } }` without stack traces or internals

Domain logic lives in `packages/services`; React components only render and call APIs.

## Tenant isolation

Every tenant row has `organizationId`. `releaseScopeWhere(scope)` additionally restricts
label-scoped and artist-scoped users. Integration tests assert that another organization
gets 404 for releases, assets and deliveries.

## Lifecycles (independent)

* Release: `DRAFT → VALIDATING/VALIDATION_FAILED → READY → ACTION_REQUIRED → ARCHIVED`
* Delivery: `PREPARING → PREPARED → QUEUED → UPLOADING → UPLOADED | INTERRUPTED | FAILED | CANCELLED`
* Partner acknowledgement: `NOT_APPLICABLE → PENDING → ACCEPTED | REJECTED` (manual)

Nothing is ever labelled “Live”, “Distributed” or “Published”.

## Delivery

* **Prepare** (`prepareDelivery`): server re-validation, rule gates, redelivery checks, plan →
  Delivery row with the immutable release snapshot + snapshot hash + rule fingerprint →
  worker builds the package (copies assets with SHA-256 verification, strips JPEG metadata,
  writes and independently verifies the Excel file, writes a local-only manifest). **No network.**
* Any release edit marks prepared packages **stale**; a rule change changes the fingerprint
  and blocks sending until re-preparation.
* **Send** (`sendDelivery`): requires `delivery.send`, the exact values shown in the
  confirmation modal, an idempotency key, and passes all checks again; an optimistic update
  `PREPARED → QUEUED` + a partial unique index (one active delivery per release) prevent duplicates.
* **Worker** (`processDeliveryJob`): DB lock `QUEUED → UPLOADING`, re-checks requester
  permission, rules, host key and package hashes, connects (host key must match), uploads
  WAV → artwork → Excel, never overwrites/deletes remote files, records 8 MiB confirmed
  checkpoints, verifies remote **size** (no cryptographic claim). Only network errors are retried
  (bounded exponential backoff). Restart reconciliation marks ambiguous jobs `INTERRUPTED`.

## Storage

Keys are generated from ids only (`organizations/<org>/releases/<release>/audio/<asset>.wav`).
Local provider: path validation, symlink rejection, `O_NOFOLLOW`. S3 provider: private bucket.
Uploads: 8 MiB chunks, offset-checked appends, signature sniffing, SHA-256, quotas, expiry.
Media is streamed through authorized routes with HTTP Range support.

## Data

60 tables (see `packages/database/prisma/schema.prisma`). Money is `NUMERIC(20,8)` + decimal.js;
day-only values are `DATE`; audit logs are append-only via trigger; partner rule versions are
immutable via trigger; search uses `pg_trgm` GIN indexes.
