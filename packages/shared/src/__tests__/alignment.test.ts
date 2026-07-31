import { describe, expect, it } from 'vitest';
import {
  MAX_TEMPO,
  MIN_TEMPO,
  charBudgetForSlot,
  clampTempo,
  mergeAdjacentSegments,
  normalizeSegments,
  overflowRatio,
  planAlignment,
} from '../alignment.js';
import type { TranscriptSegment } from '../types.js';

const segment = (over: Partial<TranscriptSegment> & { id: string }): TranscriptSegment => ({
  speakerId: 'SPEAKER_00',
  startMs: 0,
  endMs: 1000,
  sourceText: 'hello',
  ...over,
});

describe('clampTempo', () => {
  it('keeps tempo inside the safe window', () => {
    expect(clampTempo(3)).toBe(MAX_TEMPO);
    expect(clampTempo(0.1)).toBe(MIN_TEMPO);
    expect(clampTempo(1.1)).toBeCloseTo(1.1);
  });

  it('falls back to 1 for nonsense input', () => {
    expect(clampTempo(Number.NaN)).toBe(1);
    expect(clampTempo(-2)).toBe(1);
  });
});

describe('planAlignment', () => {
  it('places segments at their original start time', () => {
    const plan = planAlignment(
      [segment({ id: 'a', startMs: 0, endMs: 2000 }), segment({ id: 'b', startMs: 5000, endMs: 7000 })],
      { a: 2000, b: 2000 },
    );
    expect(plan[0]?.startMs).toBe(0);
    expect(plan[1]?.startMs).toBe(5000);
  });

  it('does not speed up audio that already fits', () => {
    const plan = planAlignment([segment({ id: 'a', startMs: 0, endMs: 4000 })], { a: 1500 });
    expect(plan[0]?.tempoFactor).toBe(1);
    expect(plan[0]?.overflow).toBe(false);
  });

  it('speeds up a long line but never past the safe ceiling', () => {
    const plan = planAlignment(
      [
        segment({ id: 'a', startMs: 0, endMs: 1000 }),
        segment({ id: 'b', startMs: 1000, endMs: 2000 }),
      ],
      { a: 9000, b: 500 },
    );
    expect(plan[0]?.tempoFactor).toBe(MAX_TEMPO);
    expect(plan[0]?.overflow).toBe(true);
  });

  it('lets a line borrow the silent gap before the next speaker', () => {
    const plan = planAlignment(
      [
        segment({ id: 'a', startMs: 0, endMs: 1000 }),
        segment({ id: 'b', startMs: 4000, endMs: 5000 }),
      ],
      { a: 3500, b: 900 },
    );
    // 1000ms slot + 3000ms gap = 4000ms available, so 3500ms fits untouched.
    expect(plan[0]?.tempoFactor).toBe(1);
    expect(plan[0]?.overflow).toBe(false);
  });

  it('reports the overflow ratio', () => {
    const plan = planAlignment(
      [
        segment({ id: 'a', startMs: 0, endMs: 500 }),
        segment({ id: 'b', startMs: 500, endMs: 1000 }),
      ],
      { a: 8000, b: 100 },
    );
    expect(overflowRatio(plan)).toBeCloseTo(0.5);
  });

  it('sorts unordered input before planning', () => {
    const plan = planAlignment(
      [segment({ id: 'b', startMs: 3000, endMs: 4000 }), segment({ id: 'a', startMs: 0, endMs: 1000 })],
      { a: 900, b: 900 },
    );
    expect(plan.map((p) => p.segmentId)).toEqual(['a', 'b']);
  });
});

describe('charBudgetForSlot', () => {
  it('scales with slot length and keeps a sane floor', () => {
    expect(charBudgetForSlot(1000)).toBe(14);
    expect(charBudgetForSlot(5000)).toBe(70);
    expect(charBudgetForSlot(100)).toBe(12);
  });
});

describe('mergeAdjacentSegments', () => {
  it('merges same-speaker segments separated by a tiny gap', () => {
    const merged = mergeAdjacentSegments([
      segment({ id: 'a', startMs: 0, endMs: 1000, sourceText: 'Salom' }),
      segment({ id: 'b', startMs: 1200, endMs: 2000, sourceText: 'dunyo' }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.sourceText).toBe('Salom dunyo');
    expect(merged[0]?.endMs).toBe(2000);
  });

  it('never merges across speakers', () => {
    const merged = mergeAdjacentSegments([
      segment({ id: 'a', startMs: 0, endMs: 1000, speakerId: 'SPEAKER_00' }),
      segment({ id: 'b', startMs: 1100, endMs: 2000, speakerId: 'SPEAKER_01' }),
    ]);
    expect(merged).toHaveLength(2);
  });

  it('respects the maximum merged duration', () => {
    const merged = mergeAdjacentSegments(
      [
        segment({ id: 'a', startMs: 0, endMs: 15_000 }),
        segment({ id: 'b', startMs: 15_100, endMs: 30_000 }),
      ],
      400,
      20_000,
    );
    expect(merged).toHaveLength(2);
  });
});

describe('normalizeSegments', () => {
  it('removes overlaps so two dubbed lines never collide', () => {
    const result = normalizeSegments([
      segment({ id: 'a', startMs: 0, endMs: 3000 }),
      segment({ id: 'b', startMs: 2000, endMs: 4000 }),
    ]);
    expect(result[0]!.endMs).toBeLessThanOrEqual(result[1]!.startMs);
  });

  it('drops empty and zero-length segments', () => {
    const result = normalizeSegments([
      segment({ id: 'a', startMs: 0, endMs: 0 }),
      segment({ id: 'b', startMs: 100, endMs: 200, sourceText: '   ' }),
      segment({ id: 'c', startMs: 300, endMs: 400 }),
    ]);
    expect(result.map((s) => s.id)).toEqual(['c']);
  });
});
