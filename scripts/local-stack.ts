/**
 * Local stack WITHOUT Docker (development and end-to-end tests):
 *   - PostgreSQL via PGlite (WASM) served on a TCP port, data persisted in ./data/pglite
 *   - all migrations applied from the repository
 *   - roles/permissions + Zvonko Digital partner seeded
 *   - first administrator bootstrapped from OCEAN_ADMIN_EMAIL / OCEAN_ADMIN_PASSWORD
 *   - Next.js started with OCEAN_INLINE_JOBS=1 (worker jobs run in-process, no Redis)
 *
 * Usage:
 *   OCEAN_ADMIN_EMAIL=admin@example.test OCEAN_ADMIN_PASSWORD='...' npx tsx scripts/local-stack.ts [--prod] [--port 3000] [--fresh]
 *
 * This is NOT a production deployment. Production uses docker-compose (PostgreSQL, Redis, MinIO, worker).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const root = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const prod = args.includes("--prod");
const fresh = args.includes("--fresh");
const port = Number(args[args.indexOf("--port") + 1]) || 3000;
const dataDir = path.resolve(process.env.OCEAN_LOCAL_DATA ?? path.join(root, "data"));
const dbPort = Number(process.env.OCEAN_LOCAL_DB_PORT ?? 55432);

async function main() {
  if (fresh) rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(path.join(dataDir, "storage"), { recursive: true });
  mkdirSync(path.join(dataDir, "staging"), { recursive: true });

  // Local-only secrets, generated once and kept in the (gitignored) data directory.
  const secretsFile = path.join(dataDir, "local-secrets.json");
  const secrets = existsSync(secretsFile)
    ? (JSON.parse(readFileSync(secretsFile, "utf8")) as { authSecret: string; credKey: string })
    : { authSecret: randomBytes(32).toString("base64url"), credKey: randomBytes(32).toString("base64") };
  writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });

  const db = await PGlite.create({ dataDir: path.join(dataDir, "pglite"), extensions: { pg_trgm, citext } });
  await db.exec(`CREATE TABLE IF NOT EXISTS _prisma_migrations (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz, migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`);
  const migDir = path.join(root, "packages/database/prisma/migrations");
  const applied = new Set((await db.query<{ migration_name: string }>("SELECT migration_name FROM _prisma_migrations")).rows.map((r) => r.migration_name));
  for (const m of readdirSync(migDir).filter((d) => /^\d+_/.test(d)).sort()) {
    if (applied.has(m)) continue;
    await db.exec(readFileSync(path.join(migDir, m, "migration.sql"), "utf8"));
    await db.query("INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ($1, $2, $3, now(), 1)", [randomBytes(16).toString("hex"), "local", m]);
    console.log(`[local] applied migration ${m}`);
  }
  const server = new PGLiteSocketServer({ db, port: dbPort, host: "127.0.0.1" });
  await server.start();
  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres?sslmode=disable&connection_limit=1&pool_timeout=60&pgbouncer=true`;

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    AUTH_SECRET: process.env.AUTH_SECRET ?? secrets.authSecret,
    CREDENTIAL_ENCRYPTION_KEY: process.env.CREDENTIAL_ENCRYPTION_KEY ?? secrets.credKey,
    APP_URL: process.env.APP_URL ?? `http://localhost:${port}`,
    NEXTAUTH_URL: process.env.APP_URL ?? `http://localhost:${port}`,
    STORAGE_PROVIDER: "local",
    STORAGE_ROOT: path.join(dataDir, "storage"),
    STAGING_ROOT: path.join(dataDir, "staging"),
    OCEAN_INLINE_JOBS: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    ...(prod ? { OCEAN_ALLOW_INLINE_IN_PRODUCTION_BUILD: "local-e2e", ALLOW_INSECURE_HTTP: "1" } : {}),
  };
  Object.assign(process.env, env);

  const svc = await import("@ocean/services");
  await svc.seedRolesAndPermissions();
  await svc.ensurePartner("zvonko-digital");
  const { prisma } = await import("@ocean/database");
  const hasAdmin = await prisma.userRole.count({ where: { role: { key: "SUPER_ADMIN" } } });
  if (!hasAdmin) {
    const email = process.env.OCEAN_ADMIN_EMAIL, password = process.env.OCEAN_ADMIN_PASSWORD;
    if (!email || !password) {
      console.log("[local] No administrator yet. Set OCEAN_ADMIN_EMAIL and OCEAN_ADMIN_PASSWORD and restart to bootstrap one.");
    } else {
      await svc.bootstrapAdmin({ email, displayName: process.env.OCEAN_ADMIN_NAME ?? "Administrator", password, organizationName: process.env.OCEAN_ORG_NAME ?? "Ocean Delivery", organizationSlug: "ocean-delivery" });
      console.log(`[local] Bootstrapped administrator ${email}.`);
    }
  }
  await prisma.$disconnect();

  const web = path.join(root, "apps/web");
  const child = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), prod ? "start" : "dev", "-p", String(port)], { cwd: web, env, stdio: "inherit" });
  console.log(`[local] Ocean Delivery on http://localhost:${port} (database: PGlite on 127.0.0.1:${dbPort}, jobs inline)`);
  // Always close PGlite cleanly: an unclean exit can leave the WAL without a valid checkpoint.
  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    if (child.exitCode === null) child.kill();
    await server.stop().catch(() => undefined);
    await db.close().catch((e) => console.error("[local] database close failed", e));
    console.log("[local] database closed cleanly");
    process.exit(code);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  child.on("exit", (code) => void stop(code ?? 0));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
