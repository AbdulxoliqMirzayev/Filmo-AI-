import type { PrismaClient } from '@filmo/database';
import {
  AppError,
  calculateProgress,
  canTransition,
  type ErrorCode,
  type JobStatus,
  type PipelineStage,
} from '@filmo/shared';
import type { Env, Logger } from '@filmo/config';
import { estimateCostUsd, type UsageSample } from '@filmo/config';
import { publishProgress } from './redis.js';

/**
 * Durable job state.
 *
 * Progress is written to Postgres FIRST (so a page refresh always sees the
 * truth) and mirrored into Redis for cheap reads. Doing it the other way round
 * would let a Redis flush erase a user's progress bar.
 */

export async function beginStage(
  prisma: PrismaClient,
  jobId: string,
  stage: PipelineStage,
  env: Env,
): Promise<void> {
  const job = await prisma.dubJob.findUnique({ where: { id: jobId }, select: { status: true } });
  if (!job) throw new AppError('NOT_FOUND', 'Job disappeared mid-pipeline');

  // Replaying the same stage after a restart is legal; going backwards is not.
  if (!canTransition(job.status as JobStatus, stage)) {
    throw new AppError('JOB_NOT_RETRYABLE', `Illegal transition ${job.status} -> ${stage}`);
  }

  const progress = calculateProgress(stage, 0);

  await prisma.$transaction([
    prisma.dubJob.update({
      where: { id: jobId },
      data: {
        status: stage,
        progress,
        ...(stage === 'VALIDATING' ? { startedAt: new Date() } : {}),
      },
    }),
    prisma.jobEvent.create({
      data: { jobId, status: stage, progress, messageKey: `stages.${stage}` },
    }),
  ]);

  await publishProgress(jobId, { status: stage, progress }, env).catch(() => undefined);
}

export async function updateProgress(
  prisma: PrismaClient,
  jobId: string,
  stage: PipelineStage,
  withinStage: number,
  env: Env,
): Promise<void> {
  const progress = calculateProgress(stage, withinStage);

  // Cheap path: Redis only. The DB is updated at stage boundaries, so we do not
  // write a row for every 1% of a TTS batch.
  await publishProgress(jobId, { status: stage, progress }, env).catch(() => undefined);

  await prisma.dubJob
    .updateMany({
      where: { id: jobId, progress: { lt: progress } },
      data: { progress },
    })
    .catch(() => undefined);
}

export async function completeStage(
  prisma: PrismaClient,
  jobId: string,
  stage: PipelineStage,
  durationMs: number,
): Promise<void> {
  await prisma.jobEvent.create({
    data: {
      jobId,
      status: stage,
      progress: calculateProgress(stage, 1),
      messageKey: `stages.${stage}`,
      durationMs,
    },
  });
}

export async function completeJob(
  prisma: PrismaClient,
  jobId: string,
  env: Env,
): Promise<void> {
  await prisma.$transaction([
    prisma.dubJob.update({
      where: { id: jobId },
      data: { status: 'COMPLETED', progress: 100, finishedAt: new Date(), errorCode: null },
    }),
    prisma.jobEvent.create({
      data: { jobId, status: 'COMPLETED', progress: 100, messageKey: 'stages.COMPLETED' },
    }),
  ]);

  await publishProgress(jobId, { status: 'COMPLETED', progress: 100 }, env).catch(() => undefined);
}

export async function failJob(
  prisma: PrismaClient,
  jobId: string,
  error: AppError,
  env: Env,
  logger: Logger,
): Promise<void> {
  const status: JobStatus = error.code === 'JOB_CANCELLED' ? 'CANCELLED' : 'FAILED';

  logger.error('job failed', { jobId, code: error.code, status });

  await prisma
    .$transaction([
      prisma.dubJob.update({
        where: { id: jobId },
        data: {
          status,
          finishedAt: new Date(),
          errorCode: error.code,
          // Operator-facing only; never returned to a user.
          errorDetail: error.message.slice(0, 500),
        },
      }),
      prisma.jobEvent.create({
        data: {
          jobId,
          status,
          progress: 0,
          messageKey: `stages.${status}`,
          errorCode: error.code,
        },
      }),
    ])
    .catch((dbError: unknown) => {
      logger.error('could not persist job failure', { jobId, err: dbError });
    });

  await publishProgress(jobId, { status, progress: 0 }, env).catch(() => undefined);
}

export async function incrementAttempt(prisma: PrismaClient, jobId: string): Promise<number> {
  const job = await prisma.dubJob.update({
    where: { id: jobId },
    data: { attempt: { increment: 1 } },
    select: { attempt: true },
  });
  return job.attempt;
}

/** True when the user pressed cancel while this job was running. */
export async function isCancelledInDb(prisma: PrismaClient, jobId: string): Promise<boolean> {
  const job = await prisma.dubJob.findUnique({
    where: { id: jobId },
    select: { cancelRequested: true },
  });
  return job?.cancelRequested ?? false;
}

/**
 * Record what a provider call actually cost.
 *
 * `estimatedCostUsd` is derived from a local price table and is labelled
 * "estimated" everywhere it surfaces — it is a budgeting aid, not an invoice.
 */
export async function recordUsage(
  prisma: PrismaClient,
  input: { userId: string; projectId: string; sample: UsageSample },
): Promise<void> {
  await prisma.usageRecord
    .create({
      data: {
        userId: input.userId,
        projectId: input.projectId,
        provider: input.sample.provider,
        model: input.sample.model,
        operation: input.sample.operation,
        inputTokens: input.sample.inputTokens ?? null,
        outputTokens: input.sample.outputTokens ?? null,
        audioSeconds: input.sample.audioSeconds ?? null,
        characters: input.sample.characters ?? null,
        latencyMs: input.sample.latencyMs,
        estimatedCostUsd: estimateCostUsd(input.sample),
      },
    })
    .catch(() => {
      // Usage accounting must never fail a user's dub.
    });
}

export function errorCodeForStage(stage: PipelineStage): ErrorCode {
  const map: Partial<Record<PipelineStage, ErrorCode>> = {
    VALIDATING: 'CORRUPT_MEDIA',
    EXTRACTING_AUDIO: 'AUDIO_EXTRACTION_FAILED',
    TRANSCRIBING: 'TRANSCRIPTION_FAILED',
    DIARIZING: 'DIARIZATION_FAILED',
    TRANSLATING: 'TRANSLATION_FAILED',
    GENERATING_VOICES: 'TTS_FAILED',
    ALIGNING_AUDIO: 'ALIGNMENT_FAILED',
    MIXING: 'MIXING_FAILED',
    RENDERING_VIDEO: 'RENDER_FAILED',
    UPLOADING_RESULT: 'STORAGE_FAILED',
  };
  return map[stage] ?? 'INTERNAL_ERROR';
}
