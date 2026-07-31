import { Worker, type Job } from 'bullmq';
import { AppError, dubJobPayloadSchema, type DubJobPayload } from '@filmo/shared';
import { createLogger, loadEnv } from '@filmo/config';
import { disconnectPrisma, prisma } from '@filmo/database';
import { runPipeline } from './pipeline.js';
import { acquireJobLock, closeRedis, getRedis, releaseJobLock, renewJobLock } from './lib/redis.js';
import { incrementAttempt } from './lib/job-state.js';
import { startRetentionSweeper } from './retention.js';

const DUB_QUEUE_NAME = 'filmo:dub';
const LOCK_TTL_MS = 5 * 60 * 1000;

/**
 * Worker entrypoint.
 *
 * Deployed as its own Railway service — separate from the API — because video
 * work is CPU- and memory-hungry and must not compete with request handling.
 * Scaling it is a matter of raising the replica count; the Redis lock keeps two
 * replicas from grabbing the same job.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ name: 'worker' });

  // One AbortController for the whole process: on SIGTERM every running stage
  // is told to stop, so containers drain cleanly instead of being killed.
  const shutdownController = new AbortController();

  const worker = new Worker<DubJobPayload>(
    DUB_QUEUE_NAME,
    async (job: Job<DubJobPayload>) => {
      const payload = dubJobPayloadSchema.parse(job.data);
      const jobLogger = logger.child({ jobId: payload.jobId, bullJobId: job.id });

      const lockToken = await acquireJobLock(payload.jobId, LOCK_TTL_MS, env);
      if (!lockToken) {
        // Another replica already owns this job. Returning (rather than
        // throwing) avoids a pointless retry storm.
        jobLogger.warn('job already locked by another worker, skipping');
        return;
      }

      // Keep the lock alive while a long stage runs; otherwise a 6-minute
      // render would let a second worker in halfway through.
      const renewTimer = setInterval(() => {
        void renewJobLock(payload.jobId, lockToken, LOCK_TTL_MS, env);
      }, LOCK_TTL_MS / 3);

      try {
        const attempt = await incrementAttempt(prisma, payload.jobId);
        jobLogger.info('processing job', { attempt });

        await runPipeline({
          jobId: payload.jobId,
          projectId: payload.projectId,
          userId: payload.userId,
          resumeFrom: payload.resumeFrom,
          prisma,
          env,
          logger: jobLogger,
          signal: shutdownController.signal,
        });
      } finally {
        clearInterval(renewTimer);
        await releaseJobLock(payload.jobId, lockToken, env);
      }
    },
    {
      connection: getRedis(env),
      concurrency: env.WORKER_CONCURRENCY,
      // The job's own stall detection: a stage may legitimately take minutes.
      lockDuration: LOCK_TTL_MS,
      stalledInterval: 60_000,
    },
  );

  worker.on('failed', (job, error) => {
    logger.error('bull job failed', {
      bullJobId: job?.id,
      jobId: job?.data?.jobId,
      attemptsMade: job?.attemptsMade,
      code: error instanceof AppError ? error.code : undefined,
      err: error,
    });
  });

  worker.on('completed', (job) => {
    logger.info('bull job completed', { bullJobId: job.id, jobId: job.data?.jobId });
  });

  worker.on('error', (error) => {
    logger.error('worker error', { err: error });
  });

  const stopSweeper = startRetentionSweeper({ prisma, env, logger });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('shutting down', { signal });
    shutdownController.abort();
    stopSweeper();
    // `close(true)` would abandon running jobs; we let them observe the abort
    // signal and record a clean CANCELLED/FAILED state first.
    await worker.close().catch(() => undefined);
    await closeRedis().catch(() => undefined);
    await disconnectPrisma().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled rejection', { err: reason instanceof Error ? reason : String(reason) });
  });

  logger.info('worker started', {
    queue: DUB_QUEUE_NAME,
    concurrency: env.WORKER_CONCURRENCY,
    providerMode: env.PROVIDER_MODE,
    storageDriver: env.STORAGE_DRIVER,
  });
}

main().catch((error: unknown) => {
  console.error('Failed to start worker:', error);
  process.exit(1);
});
