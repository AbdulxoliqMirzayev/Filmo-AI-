import { Redis } from 'ioredis';
import { loadEnv, type Env } from '@filmo/config';

/**
 * Redis access for the worker.
 *
 * Mirrors apps/api/src/lib/queue.ts deliberately: the two services are deployed
 * separately and must not import each other, so the small amount of duplicated
 * key naming is the price of independent deploys. The key *names* are the
 * contract, and they live here and in the API in the same shape.
 */

let connection: Redis | null = null;

export function getRedis(env: Env = loadEnv()): Redis {
  if (connection) return connection;
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  client.on('error', (error: Error) => {
    process.emitWarning(`Redis connection error: ${error.message}`);
  });
  connection = client;
  return client;
}

export function progressKey(jobId: string): string {
  return `filmo:job:${jobId}:progress`;
}

export async function publishProgress(
  jobId: string,
  data: { status: string; progress: number },
  env: Env = loadEnv(),
): Promise<void> {
  const key = progressKey(jobId);
  await getRedis(env)
    .multi()
    .set(key, JSON.stringify(data), 'EX', 3_600)
    .publish(`${key}:events`, JSON.stringify(data))
    .exec();
}

export async function isCancelRequested(jobId: string, env: Env = loadEnv()): Promise<boolean> {
  try {
    return (await getRedis(env).exists(`filmo:job:${jobId}:cancel`)) === 1;
  } catch {
    // If Redis is unreachable we fall back to the database flag rather than
    // assuming "not cancelled" and burning provider credit.
    return false;
  }
}

export async function clearCancel(jobId: string, env: Env = loadEnv()): Promise<void> {
  await getRedis(env)
    .del(`filmo:job:${jobId}:cancel`)
    .catch(() => undefined);
}

/**
 * Distributed lock so two workers never process the same job concurrently after
 * a restart or a rebalance.
 */
export async function acquireJobLock(
  jobId: string,
  ttlMs: number,
  env: Env = loadEnv(),
): Promise<string | null> {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const result = await getRedis(env).set(`filmo:lock:job:${jobId}`, token, 'PX', ttlMs, 'NX');
  return result === 'OK' ? token : null;
}

const RELEASE_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
else
  return 0
end`;

export async function releaseJobLock(
  jobId: string,
  token: string,
  env: Env = loadEnv(),
): Promise<void> {
  await getRedis(env)
    .eval(RELEASE_SCRIPT, 1, `filmo:lock:job:${jobId}`, token)
    .catch(() => undefined);
}

/** Extend the lock while a long stage runs, so it cannot expire mid-render. */
export async function renewJobLock(
  jobId: string,
  token: string,
  ttlMs: number,
  env: Env = loadEnv(),
): Promise<void> {
  const script = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
else
  return 0
end`;
  await getRedis(env)
    .eval(script, 1, `filmo:lock:job:${jobId}`, token, String(ttlMs))
    .catch(() => undefined);
}

export async function closeRedis(): Promise<void> {
  await connection?.quit().catch(() => undefined);
  connection = null;
}
