import { describe, expect, it } from 'vitest';
import {
  PIPELINE_STAGES,
  calculateProgress,
  canTransition,
  completedStages,
  isTerminalStatus,
  nextStage,
  stageRange,
} from '../stages.js';

describe('progress calculation', () => {
  it('starts at 0 and ends at 100', () => {
    expect(calculateProgress('UPLOADED', 0)).toBe(0);
    expect(calculateProgress('COMPLETED')).toBe(100);
  });

  it('is monotonically non-decreasing across the pipeline', () => {
    let previous = -1;
    for (const stage of PIPELINE_STAGES) {
      const value = calculateProgress(stage, 0);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('interpolates inside a stage slice', () => {
    const { start, end } = stageRange('TRANSCRIBING');
    expect(calculateProgress('TRANSCRIBING', 0)).toBe(start);
    expect(calculateProgress('TRANSCRIBING', 1)).toBe(end);
    const mid = calculateProgress('TRANSCRIBING', 0.5);
    expect(mid).toBeGreaterThan(start);
    expect(mid).toBeLessThan(end);
  });

  it('clamps out-of-range and non-finite within-stage values', () => {
    const { start, end } = stageRange('MIXING');
    expect(calculateProgress('MIXING', -5)).toBe(start);
    expect(calculateProgress('MIXING', 42)).toBe(end);
    expect(calculateProgress('MIXING', Number.NaN)).toBe(start);
  });

  it('never reports 100% before the pipeline is actually complete', () => {
    for (const stage of PIPELINE_STAGES) {
      if (stage === 'COMPLETED') continue;
      expect(calculateProgress(stage, 1)).toBeLessThan(100);
    }
  });
});

describe('stage transitions', () => {
  it('allows forward movement and replay of the same stage', () => {
    expect(canTransition('TRANSCRIBING', 'TRANSLATING')).toBe(true);
    expect(canTransition('TRANSCRIBING', 'TRANSCRIBING')).toBe(true);
  });

  it('rejects backward movement', () => {
    expect(canTransition('MIXING', 'TRANSCRIBING')).toBe(false);
  });

  it('always allows moving to a failure state', () => {
    expect(canTransition('TRANSLATING', 'FAILED')).toBe(true);
    expect(canTransition('TRANSLATING', 'CANCELLED')).toBe(true);
  });

  it('refuses to move out of a terminal state', () => {
    expect(canTransition('COMPLETED', 'MIXING')).toBe(false);
    expect(canTransition('CANCELLED', 'FAILED')).toBe(false);
  });

  it('walks the pipeline with nextStage until COMPLETED', () => {
    let stage = PIPELINE_STAGES[0];
    let steps = 0;
    while (stage && stage !== 'COMPLETED' && steps < 50) {
      const next = nextStage(stage);
      expect(next).not.toBeNull();
      stage = next!;
      steps += 1;
    }
    expect(stage).toBe('COMPLETED');
    expect(nextStage('COMPLETED')).toBeNull();
  });
});

describe('completedStages', () => {
  it('lists every stage before the current one', () => {
    expect(completedStages('EXTRACTING_AUDIO')).toEqual(['UPLOADED', 'VALIDATING']);
    expect(completedStages('UPLOADED')).toEqual([]);
    expect(completedStages('FAILED')).toEqual([]);
  });
});

describe('isTerminalStatus', () => {
  it('recognises all four terminal states', () => {
    expect(isTerminalStatus('COMPLETED')).toBe(true);
    expect(isTerminalStatus('FAILED')).toBe(true);
    expect(isTerminalStatus('CANCELLED')).toBe(true);
    expect(isTerminalStatus('EXPIRED')).toBe(true);
    expect(isTerminalStatus('MIXING')).toBe(false);
  });
});
