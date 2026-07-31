import { describe, expect, it } from 'vitest';
import {
  AppError,
  PIPELINE_STAGES,
  calculateProgress,
  classifyRetry,
  planAlignment,
} from '@filmo/shared';
import { EXECUTABLE_STAGES } from '../pipeline.js';
import { errorCodeForStage } from '../lib/job-state.js';

describe('pipeline stage coverage', () => {
  it('implements a handler for every stage between UPLOADED and COMPLETED', () => {
    const expected = PIPELINE_STAGES.filter(
      (stage) => stage !== 'UPLOADED' && stage !== 'COMPLETED',
    );
    expect(EXECUTABLE_STAGES).toEqual(expected);
  });

  it('keeps stages in pipeline order', () => {
    const indices = EXECUTABLE_STAGES.map((stage) => PIPELINE_STAGES.indexOf(stage));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });
});

describe('stage error mapping', () => {
  it('gives every executable stage a specific error code', () => {
    for (const stage of EXECUTABLE_STAGES) {
      expect(errorCodeForStage(stage)).not.toBe('INTERNAL_ERROR');
    }
  });

  it('maps stages to the code the UI localises', () => {
    expect(errorCodeForStage('TRANSCRIBING')).toBe('TRANSCRIPTION_FAILED');
    expect(errorCodeForStage('GENERATING_VOICES')).toBe('TTS_FAILED');
    expect(errorCodeForStage('RENDERING_VIDEO')).toBe('RENDER_FAILED');
    expect(errorCodeForStage('UPLOADING_RESULT')).toBe('STORAGE_FAILED');
  });
});

describe('retry policy', () => {
  it('retries provider faults but never bad input', () => {
    expect(classifyRetry(new AppError('TTS_FAILED'))).toBe('transient');
    expect(classifyRetry(new AppError('VIDEO_TOO_LONG'))).toBe('permanent');
    // A cancellation is a decision, not a fault: retrying would ignore the user.
    expect(classifyRetry(new AppError('JOB_CANCELLED'))).toBe('permanent');
  });
});

describe('resume semantics', () => {
  it('resuming from a later stage skips the earlier ones', () => {
    const resumeIndex = EXECUTABLE_STAGES.indexOf('GENERATING_VOICES');
    expect(resumeIndex).toBeGreaterThan(0);
    // Everything before the resume point must already be persisted, which is
    // why those stages are all DB- or storage-backed.
    expect(EXECUTABLE_STAGES.slice(0, resumeIndex)).toContain('TRANSCRIBING');
    expect(EXECUTABLE_STAGES.slice(0, resumeIndex)).toContain('TRANSLATING');
  });

  it('progress only reaches 100 at COMPLETED', () => {
    for (const stage of EXECUTABLE_STAGES) {
      expect(calculateProgress(stage, 1)).toBeLessThan(100);
    }
    expect(calculateProgress('COMPLETED')).toBe(100);
  });
});

describe('alignment integration', () => {
  it('produces a placement for every synthesised segment', () => {
    const segments = [
      { id: 'a', startMs: 0, endMs: 2_000 },
      { id: 'b', startMs: 2_500, endMs: 5_000 },
    ];
    const plan = planAlignment(segments, { a: 1_900, b: 3_400 });

    expect(plan).toHaveLength(2);
    expect(plan.map((p) => p.segmentId)).toEqual(['a', 'b']);
    expect(plan.every((p) => p.tempoFactor >= 0.75 && p.tempoFactor <= 1.35)).toBe(true);
  });
});
