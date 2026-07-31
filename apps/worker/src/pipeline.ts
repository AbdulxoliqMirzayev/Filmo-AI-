import {
  AppError,
  PIPELINE_STAGES,
  classifyRetry,
  stageIndex,
  type PipelineStage,
} from '@filmo/shared';
import { createLogMetrics, type Env, type Logger } from '@filmo/config';
import type { PrismaClient } from '@filmo/database';
import { getStorage, withWorkspace } from '@filmo/media';
import { createProviders } from '@filmo/providers';
import type { JobContext, StageHandler } from './context.js';
import { extractAudioStage, validateStage } from './stages/prepare.js';
import { diarizeStage, transcribeStage } from './stages/transcribe.js';
import { translateStage } from './stages/translate.js';
import { alignAudioStage, generateVoicesStage } from './stages/voices.js';
import { mixStage, renderStage, uploadResultStage } from './stages/render.js';
import {
  beginStage,
  completeJob,
  completeStage,
  errorCodeForStage,
  failJob,
  isCancelledInDb,
  updateProgress,
} from './lib/job-state.js';
import { clearCancel, isCancelRequested } from './lib/redis.js';

/**
 * Pipeline orchestration.
 *
 * Design rules that make restarts safe:
 *
 *  - Each stage is **idempotent**: it checks whether its output already exists
 *    (in Postgres or object storage) and skips the work if so. A worker that
 *    dies mid-render does not re-transcribe on the next attempt.
 *  - The current stage is persisted, so a resumed job continues from where it
 *    stopped rather than replaying the whole pipeline blindly.
 *  - Cancellation is polled BETWEEN stages and inside long loops, so a cancel
 *    takes effect quickly and still cleans up temp files.
 *  - Only transient failures are retried, with exponential backoff. Retrying a
 *    VIDEO_TOO_LONG would just burn money three times.
 */

const STAGE_HANDLERS: Partial<Record<PipelineStage, StageHandler>> = {
  VALIDATING: validateStage,
  EXTRACTING_AUDIO: extractAudioStage,
  TRANSCRIBING: transcribeStage,
  DIARIZING: diarizeStage,
  TRANSLATING: translateStage,
  GENERATING_VOICES: generateVoicesStage,
  ALIGNING_AUDIO: alignAudioStage,
  MIXING: mixStage,
  RENDERING_VIDEO: renderStage,
  UPLOADING_RESULT: uploadResultStage,
};

/** Stages that actually do work, in order. */
export const EXECUTABLE_STAGES = PIPELINE_STAGES.filter(
  (stage) => STAGE_HANDLERS[stage] !== undefined,
) as PipelineStage[];

export type RunPipelineInput = {
  jobId: string;
  projectId: string;
  userId: string;
  resumeFrom?: PipelineStage | undefined;
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  signal: AbortSignal;
};

export async function runPipeline(input: RunPipelineInput): Promise<void> {
  const { jobId, projectId, userId, prisma, env, signal } = input;
  const logger = input.logger.child({ jobId, projectId });
  const metrics = createLogMetrics(logger);

  const providers = createProviders(env);
  const storage = getStorage(env);

  logger.info('pipeline start', {
    providerMode: providers.mode,
    resumeFrom: input.resumeFrom ?? null,
  });

  const startIndex = resolveStartIndex(input.resumeFrom);

  try {
    await withWorkspace(async (workspace) => {
      const context: JobContext = {
        jobId,
        projectId,
        userId,
        prisma,
        env,
        logger,
        metrics,
        providers,
        storage,
        workspace,
        signal,
        state: {},
        reportProgress: (stage, within) => updateProgress(prisma, jobId, stage, within, env),
      };

      for (let i = startIndex; i < EXECUTABLE_STAGES.length; i += 1) {
        const stage = EXECUTABLE_STAGES[i];
        if (!stage) continue;

        await assertNotCancelled(prisma, jobId, env, signal);

        const handler = STAGE_HANDLERS[stage];
        if (!handler) continue;

        const startedAt = Date.now();
        await beginStage(prisma, jobId, stage, env);

        try {
          await handler(context);
        } catch (error) {
          throw wrapStageError(stage, error);
        }

        const durationMs = Date.now() - startedAt;
        await completeStage(prisma, jobId, stage, durationMs);
        metrics.timing('stage.duration', durationMs, { stage });
        logger.info('stage complete', { stage, durationMs });
      }

      await assertNotCancelled(prisma, jobId, env, signal);
    });

    await completeJob(prisma, jobId, env);
    await clearCancel(jobId, env);
    logger.info('pipeline complete');
  } catch (error) {
    const appError = AppError.from(error);

    // Transient failures bubble up so BullMQ retries with backoff; permanent
    // ones are recorded as a final failure and never retried.
    if (classifyRetry(appError) === 'transient' && appError.code !== 'JOB_CANCELLED') {
      logger.warn('pipeline transient failure, will retry', { code: appError.code });
      throw appError;
    }

    await failJob(prisma, jobId, appError, env, logger);
    await clearCancel(jobId, env);
  }
}

/**
 * When a resume point is given (e.g. regenerate from GENERATING_VOICES), start
 * there. Earlier stages are skipped because their output is already persisted.
 */
function resolveStartIndex(resumeFrom: PipelineStage | undefined): number {
  if (!resumeFrom) return 0;
  const index = EXECUTABLE_STAGES.indexOf(resumeFrom);
  return index >= 0 ? index : 0;
}

async function assertNotCancelled(
  prisma: PrismaClient,
  jobId: string,
  env: Env,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw new AppError('JOB_CANCELLED', 'Worker is shutting down');

  // Two sources on purpose: Redis is fast, the database is authoritative and
  // survives a Redis flush.
  const [redisFlag, dbFlag] = await Promise.all([
    isCancelRequested(jobId, env),
    isCancelledInDb(prisma, jobId),
  ]);

  if (redisFlag || dbFlag) throw new AppError('JOB_CANCELLED', 'Cancelled by user');
}

/** Give a raw failure the error code that matches the stage it happened in. */
function wrapStageError(stage: PipelineStage, error: unknown): AppError {
  if (error instanceof AppError) return error;
  return new AppError(errorCodeForStage(stage), `Stage ${stage} failed`, {
    cause: error,
    retryable: classifyRetry(error) === 'transient',
  });
}

export { stageIndex };
