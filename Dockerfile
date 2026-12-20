# syntax=docker/dockerfile:1.7
# Ocean Delivery — multi-stage build. Targets: web, worker, migrate.
ARG NODE_IMAGE=node:22.21.1-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ── Dependencies (lockfile-based, reproducible) ────────────────────────────
FROM base AS deps
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/shared/package.json packages/shared/
COPY packages/database/package.json packages/database/
COPY packages/security/package.json packages/security/
COPY packages/auth/package.json packages/auth/
COPY packages/metadata/package.json packages/metadata/
COPY packages/validation/package.json packages/validation/
COPY packages/storage/package.json packages/storage/
COPY packages/excel/package.json packages/excel/
COPY packages/delivery/package.json packages/delivery/
COPY packages/services/package.json packages/services/
COPY packages/partner-adapters/core/package.json packages/partner-adapters/core/
COPY packages/partner-adapters/zvonko-digital/package.json packages/partner-adapters/zvonko-digital/
RUN npm ci

# ── Build ───────────────────────────────────────────────────────────────────
FROM deps AS build
COPY . .
RUN npx prisma generate --schema packages/database/prisma/schema.prisma \
 && npm run build -w @ocean/web \
 && npm run build -w @ocean/worker

# ── Production dependencies for the worker ─────────────────────────────────
FROM deps AS prod-deps
RUN npm prune --omit=dev
COPY --from=build /app/node_modules/.prisma /app/node_modules/.prisma

# ── Migration job (one-shot, run as a deployment step — never on every start) ─
FROM build AS migrate
USER node
CMD ["sh", "-c", "npx prisma migrate deploy --schema packages/database/prisma/schema.prisma && npx tsx scripts/seed-reference.ts"]

# ── Web (Next.js standalone) ───────────────────────────────────────────────
FROM base AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
RUN mkdir -p /data/storage /data/staging && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/web/server.js"]

# ── Worker ─────────────────────────────────────────────────────────────────
FROM base AS worker
ENV NODE_ENV=production FFPROBE_PATH=/usr/bin/ffprobe
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/apps/worker/dist ./apps/worker/dist
COPY --from=build --chown=node:node /app/apps/worker/package.json ./apps/worker/package.json
RUN mkdir -p /data/storage /data/staging && chown -R node:node /data
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/worker/dist/main.js"]
