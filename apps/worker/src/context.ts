import type { PrismaClient } from '@filmo/database';
import type { Env, Logger, MetricSink } from '@filmo/config';
import type { ProviderBundle } from '@filmo/providers';
import type { StorageDriver, Workspace } from '@filmo/media';
import type { PipelineStage } from '@filmo/shared';

/**
 * Everything a stage needs, assembled once per job.
 *
 * Stages receive this and mutate `state` — the in-memory carry-over between
 * stages within a single run. Anything that must survive a worker restart is
 * written to Postgres or object storage, never left only in `state`.
 */
export type JobContext = {
  jobId: string;
  projectId: string;
  userId: string;

  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  metrics: MetricSink;
  providers: ProviderBundle;
  storage: StorageDriver;
  workspace: Workspace;

  /** Aborted when the user cancels or the worker shuts down. */
  signal: AbortSignal;

  /** Report progress within the current stage (0..1). */
  reportProgress: (stage: PipelineStage, withinStage: number) => Promise<void>;

  state: PipelineState;
};

export type PipelineState = {
  /** Local path of the downloaded original video. */
  videoPath?: string;
  /** Local path of the extracted WAV. */
  audioPath?: string;
  durationMs?: number;
  sourceVideoCodec?: string | null;

  /** Detected or user-supplied spoken language. */
  detectedLanguage?: string;
  targetLanguage?: string;

  /** segmentId -> local path of the synthesised line. */
  ttsPaths?: Record<string, string>;
  /** segmentId -> measured duration of the synthesised line. */
  ttsDurations?: Record<string, number>;

  dubTrackPath?: string;
  mixedAudioPath?: string;
  dubbedVideoPath?: string;

  /** Set when a stage decides the rest of the pipeline can be skipped. */
  overflowRatio?: number;
};

export type StageHandler = (context: JobContext) => Promise<void>;
