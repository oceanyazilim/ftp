# Known limitations and untested areas (as of 2026-12-05)

## Not verified in this environment
* **Docker images / docker-compose were not built or run** — Docker is not installed on the
  development machine. The Dockerfile and compose file are written for Dokploy but need a first
  real build (watch for: Prisma engine inclusion in the Next.js standalone output, sharp/argon2
  native binaries on Debian, MinIO image tags).
* **Redis / BullMQ with a real Redis server** was not exercised; jobs were tested through the
  same processors inline (integration + e2e). The worker bundle loads under native Node ESM and
  validates its environment.
* **Real PostgreSQL server**: all tests ran on PGlite (PostgreSQL compiled to WASM) via the
  Postgres wire protocol, applying the real migrations (including triggers and trigram indexes).
* **The real Zvonko Digital SFTP server was never contacted** (by design). SFTP was tested
  against an isolated in-process ssh2 server (password and key auth, host key verification,
  resume, collisions, permission errors, staging).
* S3/MinIO storage provider: implemented, not exercised (tests use the local provider).
* ffprobe cross-check: implemented, optional; the WAV header parser is the tested path.
* Performance targets (100k releases, 500k tracks…) are design targets — no benchmark was run.

## Functional limitations
* Partner acknowledgements are manual (no machine-readable partner feedback exists).
* Playlists & Charts, Video views and Short-form videos have no verified data source and show
  empty states. Analytics/finance use imported reports only.
* Store restrictions are recorded, but delivery of restricted releases stays blocked until the
  partner confirms how to communicate them.
* Track-level royalty splits exist in the schema/service; the splits UI covers label, release and
  contract level.
* Turkish and Russian translations cover navigation and common UI only (marked “partial”).
* Pause/resume of an *active* upload is not offered; an upload can be cancelled, and interrupted
  or failed uploads can be resumed from confirmed checkpoints.
* Code pools (`identifier_codes`) exist in the schema; there is no UI for importing/allocating pool codes yet.
* `next start` warns about `output: standalone` in the local stack; production uses `node apps/web/server.js`.
