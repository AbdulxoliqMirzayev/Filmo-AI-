/**
 * Job lifecycle: stages, terminal states and progress maths.
 *
 * Progress is derived, never stored as a free-form number the worker guesses at:
 * each stage owns a fixed [start, end] slice of 0..100 and reports 0..1 *within*
 * its own slice. That makes progress monotonic even when a worker restarts and
 * replays a stage.
 */

export const PIPELINE_STAGES = [
  'UPLOADED',
  'VALIDATING',
  'EXTRACTING_AUDIO',
  'TRANSCRIBING',
  'DIARIZING',
  'TRANSLATING',
  'GENERATING_VOICES',
  'ALIGNING_AUDIO',
  'MIXING',
  'RENDERING_VIDEO',
  'UPLOADING_RESULT',
  'COMPLETED',
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export const TERMINAL_STATUSES = ['COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED'] as const;
export type TerminalStatus = (typeof TERMINAL_STATUSES)[number];

export const JOB_STATUSES = [...PIPELINE_STAGES, 'FAILED', 'CANCELLED', 'EXPIRED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export function isTerminalStatus(status: JobStatus): status is TerminalStatus {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

export function isPipelineStage(value: unknown): value is PipelineStage {
  return typeof value === 'string' && (PIPELINE_STAGES as readonly string[]).includes(value);
}

/**
 * Weight = how much wall-clock the stage typically costs, relative to the rest.
 * Tuned against ~2 minute clips; the exact numbers only affect the smoothness of
 * the progress bar, never correctness.
 */
const STAGE_WEIGHTS: Record<PipelineStage, number> = {
  UPLOADED: 1,
  VALIDATING: 2,
  EXTRACTING_AUDIO: 4,
  TRANSCRIBING: 18,
  DIARIZING: 10,
  TRANSLATING: 14,
  GENERATING_VOICES: 24,
  ALIGNING_AUDIO: 8,
  MIXING: 6,
  RENDERING_VIDEO: 9,
  UPLOADING_RESULT: 4,
  COMPLETED: 0,
};

const TOTAL_WEIGHT = Object.values(STAGE_WEIGHTS).reduce((a, b) => a + b, 0);

const STAGE_RANGES: Record<PipelineStage, { start: number; end: number }> = (() => {
  const ranges = {} as Record<PipelineStage, { start: number; end: number }>;
  let acc = 0;
  for (const stage of PIPELINE_STAGES) {
    const start = (acc / TOTAL_WEIGHT) * 100;
    acc += STAGE_WEIGHTS[stage];
    const end = (acc / TOTAL_WEIGHT) * 100;
    ranges[stage] = { start: Math.round(start), end: Math.round(end) };
  }
  ranges.COMPLETED = { start: 100, end: 100 };
  return ranges;
})();

export function stageRange(stage: PipelineStage): { start: number; end: number } {
  return STAGE_RANGES[stage];
}

/**
 * Overall 0..100 progress.
 * @param stage        current pipeline stage
 * @param withinStage  0..1 progress inside that stage (clamped)
 */
export function calculateProgress(stage: PipelineStage, withinStage = 0): number {
  if (stage === 'COMPLETED') return 100;
  const { start, end } = STAGE_RANGES[stage];
  const ratio = Math.min(1, Math.max(0, Number.isFinite(withinStage) ? withinStage : 0));
  // 100% is reserved for COMPLETED. The last stage finishing at a literal 100
  // would tell the user the job is done while the result is still uploading.
  return Math.min(99, Math.round(start + (end - start) * ratio));
}

/** Index of a stage in the pipeline, or -1 for non-pipeline statuses. */
export function stageIndex(status: JobStatus): number {
  return (PIPELINE_STAGES as readonly string[]).indexOf(status);
}

/** Stages already finished when the job sits at `status`. */
export function completedStages(status: JobStatus): PipelineStage[] {
  const idx = stageIndex(status);
  if (idx < 0) return [];
  return PIPELINE_STAGES.slice(0, idx) as unknown as PipelineStage[];
}

/** The next stage to run, or null when the pipeline is done/terminal. */
export function nextStage(stage: PipelineStage): PipelineStage | null {
  const idx = PIPELINE_STAGES.indexOf(stage);
  if (idx < 0 || idx >= PIPELINE_STAGES.length - 1) return null;
  return PIPELINE_STAGES[idx + 1] as PipelineStage;
}

/**
 * A stage transition is legal only if it moves forward (or stays put — stages are
 * idempotent and may be replayed after a worker restart).
 */
export function canTransition(from: JobStatus, to: JobStatus): boolean {
  if (isTerminalStatus(from)) return false;
  if (to === 'FAILED' || to === 'CANCELLED' || to === 'EXPIRED') return true;
  const fromIdx = stageIndex(from);
  const toIdx = stageIndex(to);
  if (fromIdx < 0 || toIdx < 0) return false;
  return toIdx >= fromIdx;
}
