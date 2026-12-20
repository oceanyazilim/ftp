/**
 * Ocean Delivery worker. Runs every heavy or network operation outside the
 * Next.js request lifecycle: media inspection, package preparation, SFTP
 * uploads, connection tests, imports, report generation and maintenance.
 *
 * Only jobs explicitly created by authorized users are processed. On restart,
 * deliveries left in an ambiguous state are reconciled to INTERRUPTED and are
 * never resent automatically.
 */
import { createServer } from "node:http";
import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import { Worker, type Job } from "bullmq";
import { prisma } from "@ocean/database";
import { QUEUES } from "@ocean/delivery";
import { isAppError, redact, registerPathRoot } from "@ocean/shared";
import { vaultConfigured } from "@ocean/security";
import { ensurePartner, processJob, queue, reconcileDeliveries, redisConnection, seedRolesAndPermissions } from "@ocean/services";

const workerId = `${hostname()}-${process.pid}-${randomBytes(3).toString("hex")}`;
const shutdown = new AbortController();
const log = (msg: string) => console.log(`[worker ${new Date().toISOString()}] ${redact(msg)}`);

function assertEnv() {
  const missing = ["DATABASE_URL", "REDIS_URL"].filter((k) => !process.env[k]);
  if ((process.env.STORAGE_PROVIDER ?? "local") === "local" && !process.env.STORAGE_ROOT) missing.push("STORAGE_ROOT");
  if (missing.length) throw new Error(`Missing required environment: ${missing.join(", ")}`);
  if (!vaultConfigured()) log("WARNING: CREDENTIAL_ENCRYPTION_KEY is not configured — SFTP credentials cannot be decrypted, deliveries will fail safely.");
  registerPathRoot(process.env.STORAGE_ROOT);
  registerPathRoot(process.env.STAGING_ROOT);
}

const lastPublish = new Map<string, number>();
const deps = {
  workerId,
  signal: shutdown.signal,
  publishProgress: (deliveryId: string, p: object) => {
    const now = Date.now();
    if (now - (lastPublish.get(deliveryId) ?? 0) < 400) return;
    lastPublish.set(deliveryId, now);
    void redisConnection().set(`ocean:progress:${deliveryId}`, JSON.stringify({ ...p, at: now }), "EX", 3600).catch(() => undefined);
  },
  isCancelled: async (deliveryId: string) => (await redisConnection().get(`ocean:cancel:${deliveryId}`)) === "1",
};

async function handle(queueName: string, job: Job) {
  const started = Date.now();
  try {
    const result = await processJob(queueName, job.name, job.data as Record<string, unknown>, deps);
    log(`${queueName}:${job.name} ${job.id} done in ${Date.now() - started} ms`);
    return result;
  } catch (e) {
    log(`${queueName}:${job.name} ${job.id} failed: ${(e as Error).message}`);
    // Structured errors so the web app can show a proper message (enqueueAndWait).
    if (isAppError(e)) throw new Error(JSON.stringify({ code: e.code, message: redact(e.message), status: e.status }));
    throw new Error(redact((e as Error).message ?? "Worker error"));
  }
}

async function main() {
  assertEnv();
  await prisma.$queryRaw`SELECT 1`;
  await seedRolesAndPermissions();
  await ensurePartner("zvonko-digital");

  const reconciled = await reconcileDeliveries(workerId, async (jobId) => {
    for (const q of [QUEUES.delivery, QUEUES.package]) {
      const j = await queue(q).getJob(jobId);
      if (j && !(await j.isCompleted()) && !(await j.isFailed())) return true;
    }
    return false;
  });
  if (reconciled) log(`Reconciled ${reconciled} delivery record(s) left in an ambiguous state (not resent).`);

  const connection = redisConnection();
  const conc = (name: string, d: number) => Math.max(1, Number(process.env[`WORKER_CONCURRENCY_${name}`] ?? d));
  const workers = [
    new Worker(QUEUES.media, (j) => handle(QUEUES.media, j), { connection, concurrency: conc("MEDIA", 2) }),
    new Worker(QUEUES.package, (j) => handle(QUEUES.package, j), { connection, concurrency: conc("PACKAGE", 1) }),
    // Uploads: one at a time per worker by default; a delivery is additionally locked in PostgreSQL.
    new Worker(QUEUES.delivery, (j) => handle(QUEUES.delivery, j), { connection, concurrency: conc("DELIVERY", 1), lockDuration: 120000, stalledInterval: 60000, maxStalledCount: 0 }),
    new Worker(QUEUES.imports, (j) => handle(QUEUES.imports, j), { connection, concurrency: conc("IMPORTS", 1), lockDuration: 600000 }),
    new Worker(QUEUES.reports, (j) => handle(QUEUES.reports, j), { connection, concurrency: conc("REPORTS", 1) }),
    new Worker(QUEUES.maintenance, (j) => handle(QUEUES.maintenance, j), { connection, concurrency: 1 }),
  ];
  for (const w of workers) w.on("error", (e) => log(`worker error: ${e.message}`));

  const m = queue(QUEUES.maintenance);
  await m.upsertJobScheduler("deadline-notifications", { every: 60 * 60 * 1000 }, { name: "deadline-notifications" });
  await m.upsertJobScheduler("upload-session-cleanup", { every: 60 * 60 * 1000 }, { name: "upload-session-cleanup" });
  await m.upsertJobScheduler("audit-retention", { pattern: "30 3 * * *" }, { name: "audit-retention" });

  const health = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(shutdown.signal.aborted ? 503 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: shutdown.signal.aborted ? "stopping" : "ok" }));
    } else { res.writeHead(404); res.end(); }
  }).listen(Number(process.env.WORKER_HEALTH_PORT ?? 3100), "0.0.0.0");

  log(`Ocean Delivery worker ${workerId} started.`);

  const stop = async (sig: string) => {
    if (shutdown.signal.aborted) return;
    log(`${sig} received — stopping. Running uploads are interrupted (not resent automatically).`);
    shutdown.abort();
    await Promise.allSettled(workers.map((w) => w.close()));
    health.close();
    await prisma.$disconnect();
    connection.disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
}

main().catch((e) => {
  console.error(`[worker] fatal: ${redact((e as Error).message)}`);
  process.exit(1);
});
