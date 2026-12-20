/**
 * Real PostgreSQL for integration tests without Docker: PGlite (Postgres compiled
 * to WASM) served over the Postgres wire protocol, so Prisma connects to it like
 * any server. All migrations (including triggers) are applied from the repo.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

export interface TestDb {
  url: string;
  db: PGlite;
  stop: () => Promise<void>;
}

export async function startTestDb(): Promise<TestDb> {
  const db = await PGlite.create({ extensions: { pg_trgm, citext } });
  const dir = path.resolve(__dirname, "../../packages/database/prisma/migrations");
  for (const m of readdirSync(dir).filter((d) => /^\d+_/.test(d)).sort()) {
    await db.exec(readFileSync(path.join(dir, m, "migration.sql"), "utf8"));
  }
  const port = 46000 + Math.floor(Math.random() * 10000);
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
  await server.start();
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1&pool_timeout=60&pgbouncer=true`;
  return {
    url, db,
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
