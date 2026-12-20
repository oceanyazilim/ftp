import { Queue, QueueEvents } from "bullmq";
import IORedis from "ioredis";
import { AppError } from "@ocean/shared";
import { QUEUES } from "@ocean/delivery";

let connection: IORedis | null = null;
const queues = new Map<string, Queue>();
const events = new Map<string, QueueEvents>();

export function redisConnection(): IORedis {
  if (connection) return connection;
  const url = process.env.REDIS_URL;
  if (!url) throw new AppError("redis_missing", "REDIS_URL is not configured.", 500);
  connection = new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
  return connection;
}

export function queue(name: (typeof QUEUES)[keyof typeof QUEUES]): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: redisConnection(),
      defaultJobOptions: { removeOnComplete: { age: 7 * 24 * 3600, count: 5000 }, removeOnFail: { age: 30 * 24 * 3600 } },
    });
    queues.set(name, q);
  }
  return q;
}

export function queueEvents(name: (typeof QUEUES)[keyof typeof QUEUES]): QueueEvents {
  let e = events.get(name);
  if (!e) {
    e = new QueueEvents(name, { connection: redisConnection().duplicate() });
    events.set(name, e);
  }
  return e;
}

/** Test hook: lets integration tests run job processors inline without Redis. */
type InlineRunner = (queueName: string, jobName: string, data: unknown) => Promise<unknown>;
let inline: InlineRunner | null = null;
export function setInlineQueueRunner(r: InlineRunner | null): void {
  inline = r;
}

/**
 * Local development / end-to-end test mode without Redis (OCEAN_INLINE_JOBS=1):
 * jobs run inside the calling process. Refused in production.
 */
if (process.env.OCEAN_INLINE_JOBS === "1" && !inline) {
  if (process.env.NODE_ENV === "production" && process.env.OCEAN_ALLOW_INLINE_IN_PRODUCTION_BUILD !== "local-e2e") {
    throw new AppError("inline_jobs_forbidden", "OCEAN_INLINE_JOBS is for local development only and is refused in production.", 500);
  }
  const controller = new AbortController();
  inline = async (q, j, data) => {
    const { processJob } = await import("./processors");
    return processJob(q, j, data as Record<string, unknown>, {
      workerId: `inline-${process.pid}`, signal: controller.signal, publishProgress: () => undefined, isCancelled: async () => false, backoffBaseMs: 500,
    });
  };
}

export async function enqueue(name: (typeof QUEUES)[keyof typeof QUEUES], jobName: string, data: object, opts: { jobId?: string; attempts?: number } = {}): Promise<string> {
  if (inline) {
    await inline(name, jobName, data);
    return opts.jobId ?? `inline-${Date.now()}`;
  }
  const job = await queue(name).add(jobName, data, { jobId: opts.jobId, attempts: opts.attempts ?? 1 });
  return job.id ?? "";
}

/** Enqueues and waits for the result (used for short worker-side operations such as "Test connection"). */
export async function enqueueAndWait<T>(name: (typeof QUEUES)[keyof typeof QUEUES], jobName: string, data: object, timeoutMs: number): Promise<T> {
  if (inline) return (await inline(name, jobName, data)) as T;
  const job = await queue(name).add(jobName, data, { attempts: 1, removeOnComplete: { age: 3600 }, removeOnFail: { age: 3600 } });
  try {
    return (await job.waitUntilFinished(queueEvents(name), timeoutMs)) as T;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith("{")) {
      try {
        const parsed = JSON.parse(msg) as { code: string; message: string; status?: number; details?: Record<string, unknown> };
        throw new AppError(parsed.code, parsed.message, parsed.status ?? 422, parsed.details);
      } catch (inner) {
        if (inner instanceof AppError) throw inner;
      }
    }
    throw new AppError("worker_error", msg.includes("timed out") ? "The worker did not respond in time. Is the worker service running?" : msg, 502);
  }
}
