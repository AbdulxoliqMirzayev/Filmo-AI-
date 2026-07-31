import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { DEFAULT_MAX_ATTEMPTS, type DubJobPayload } from '@filmo/shared';
import { loadEnv, type Env } from '@filmo/config';

/**
 * Queue wiring shared by the API (producer) and the worker (consumer).
 *
 * Redis carries three things in this system:
 *  1. the BullMQ job queue,
 *  2. per-job progress for fast reads,
 *  3. distributed locks so two workers never process one job.
 */

export const DUB_QUEUE_NAME = 'filmo:dub';
export const TELEGRAM_INGEST_QUEUE_NAME = 'filmo:telegram-ingest';

let connection: Redis | null = null;
let dubQueue: Queue<DubJobPayload> | null = null;

export function getRedis(env: Env = loadEnv()): Redis {
  if (connection) return connection;
  const client = new Redis(env.REDIS_URL, {
    // BullMQ requires this: it blocks on BRPOPLPUSH and must not be retried.
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: false,
  });
  client.on('error', (error: Error) => {
    // Swallowed here so an unhandled 'error' event cannot kill the process on a
    // transient blip; readiness still reports Redis as down via checkRedis().
    process.emitWarning(`Redis connection error: ${error.message}`);
  });
  connection = client;
  return client;
}

export function getDubQueue(env: Env = loadEnv()): Queue<DubJobPayload> {
  if (dubQueue) return dubQueue;
  dubQueue = new Queue<DubJobPayload>(DUB_QUEUE_NAME, {
    connection: getRedis(env),
    defaultJobOptions: {
      attempts: DEFAULT_MAX_ATTEMPTS,
      // Backoff is exponential; the worker additionally refuses to retry
      // permanent errors, so a bad upload fails once and stops.
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: 24 * 3600, count: 1_000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
  return dubQueue;
}

export function createQueueEvents(env: Env = loadEnv()): QueueEvents {
  return new QueueEvents(DUB_QUEUE_NAME, { connection: getRedis(env) });
}

/**
 * Enqueue a dubbing job.
 *
 * `jobId` is the database job id, which makes the enqueue idempotent: BullMQ
 * silently ignores a duplicate id, so a double-tap on "Start" cannot create two
 * pipelines for one project.
 */
export async function enqueueDubJob(payload: DubJobPayload, env: Env = loadEnv()): Promise<void> {
  await getDubQueue(env).add('dub', payload, { jobId: payload.jobId });
}

export async function removeDubJob(jobId: string, env: Env = loadEnv()): Promise<void> {
  const job = await getDubQueue(env).getJob(jobId);
  if (job) await job.remove().catch(() => undefined);
}

/** Cache the live progress so the SSE/polling endpoints avoid a DB hit. */
export async function publishProgress(
  jobId: string,
  data: { status: string; progress: number },
  env: Env = loadEnv(),
): Promise<void> {
  const redis = getRedis(env);
  const key = progressKey(jobId);
  await redis
    .multi()
    .set(key, JSON.stringify(data), 'EX', 3_600)
    .publish(`${key}:events`, JSON.stringify(data))
    .exec();
}

export async function readProgress(
  jobId: string,
  env: Env = loadEnv(),
): Promise<{ status: string; progress: number } | null> {
  try {
    const raw = await getRedis(env).get(progressKey(jobId));
    return raw ? (JSON.parse(raw) as { status: string; progress: number }) : null;
  } catch {
    return null;
  }
}

export function progressKey(jobId: string): string {
  return `filmo:job:${jobId}:progress`;
}

/**
 * Cancellation flag.
 *
 * Set by the API, polled by the worker between stages. A flag beats killing the
 * process: the worker gets to clean up its temp files and record a proper
 * CANCELLED event.
 */
export async function requestCancel(jobId: string, env: Env = loadEnv()): Promise<void> {
  await getRedis(env).set(`filmo:job:${jobId}:cancel`, '1', 'EX', 24 * 3600);
}

export async function isCancelRequested(jobId: string, env: Env = loadEnv()): Promise<boolean> {
  return (await getRedis(env).exists(`filmo:job:${jobId}:cancel`)) === 1;
}

export async function clearCancel(jobId: string, env: Env = loadEnv()): Promise<void> {
  await getRedis(env).del(`filmo:job:${jobId}:cancel`);
}

/**
 * Best-effort distributed lock (SET NX PX).
 *
 * Used to stop two workers from stepping on the same job's temp files after a
 * restart. Released with a Lua compare-and-delete so we can never release a
 * lock that has already been taken over by someone else.
 */
export async function acquireLock(
  key: string,
  ttlMs: number,
  env: Env = loadEnv(),
): Promise<string | null> {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const result = await getRedis(env).set(`filmo:lock:${key}`, token, 'PX', ttlMs, 'NX');
  return result === 'OK' ? token : null;
}

const RELEASE_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
else
  return 0
end`;

export async function releaseLock(key: string, token: string, env: Env = loadEnv()): Promise<void> {
  await getRedis(env)
    .eval(RELEASE_SCRIPT, 1, `filmo:lock:${key}`, token)
    .catch(() => undefined);
}

/** Bounded like `checkDatabase` — a readiness probe must never hang. */
export async function checkRedis(env: Env = loadEnv(), timeoutMs = 3_000): Promise<boolean> {
  try {
    const pong = await Promise.race([
      getRedis(env).ping(),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), timeoutMs),
      ),
    ]);
    return pong === 'PONG';
  } catch {
    return false;
  }
}

export async function closeQueue(): Promise<void> {
  await dubQueue?.close().catch(() => undefined);
  dubQueue = null;
  await connection?.quit().catch(() => undefined);
  connection = null;
}

/** Queue depth snapshot for the monitoring endpoint. */
export async function queueStats(env: Env = loadEnv()): Promise<Record<string, number>> {
  const queue = getDubQueue(env);
  const counts = await queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
  return counts as Record<string, number>;
}
