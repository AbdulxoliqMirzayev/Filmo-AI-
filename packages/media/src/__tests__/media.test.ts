import { describe, expect, it } from 'vitest';
import { AppError } from '@filmo/shared';
import { buildAtempoChain, msToTimestamp, planBoundaries } from '../audio.js';
import { assertSafeStorageKey, buildStorageKey } from '../storage.js';

describe('buildAtempoChain', () => {
  it('is a no-op when no correction is needed', () => {
    expect(buildAtempoChain(1)).toBe('anull');
    expect(buildAtempoChain(1.001)).toBe('anull');
  });

  it('emits a single atempo inside the safe window', () => {
    expect(buildAtempoChain(1.2)).toBe('atempo=1.2');
  });

  it('clamps beyond the safe window rather than producing chipmunk audio', () => {
    expect(buildAtempoChain(5)).toBe('atempo=1.35');
    expect(buildAtempoChain(0.1)).toBe('atempo=0.75');
  });

  it('never emits an atempo value ffmpeg would reject', () => {
    for (const factor of [0.1, 0.5, 0.9, 1, 1.35, 3, 10]) {
      for (const stage of buildAtempoChain(factor).split(',')) {
        if (stage === 'anull') continue;
        const value = Number(stage.replace('atempo=', ''));
        expect(value).toBeGreaterThanOrEqual(0.5);
        expect(value).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe('msToTimestamp', () => {
  it('formats hh:mm:ss.mmm', () => {
    expect(msToTimestamp(0)).toBe('00:00:00.000');
    expect(msToTimestamp(3_723_456)).toBe('01:02:03.456');
  });

  it('clamps negatives to zero', () => {
    expect(msToTimestamp(-100)).toBe('00:00:00.000');
  });
});

describe('planBoundaries', () => {
  it('returns one chunk when the audio already fits', () => {
    expect(planBoundaries(5_000, 60_000, [])).toEqual([{ startMs: 0, endMs: 5_000 }]);
  });

  it('covers the whole duration with contiguous chunks', () => {
    const boundaries = planBoundaries(100_000, 30_000, []);
    expect(boundaries[0]?.startMs).toBe(0);
    expect(boundaries[boundaries.length - 1]?.endMs).toBe(100_000);
    for (let i = 1; i < boundaries.length; i += 1) {
      expect(boundaries[i]?.startMs).toBe(boundaries[i - 1]?.endMs);
    }
  });

  it('snaps a cut to a nearby silent window instead of splitting a word', () => {
    const boundaries = planBoundaries(60_000, 30_000, [{ startMs: 31_000, endMs: 32_000 }]);
    // Ideal cut is 30 000 ms; the silence midpoint at 31 500 ms is within tolerance.
    expect(boundaries[0]?.endMs).toBe(31_500);
  });

  it('falls back to a hard cut when no silence is near the ideal point', () => {
    const boundaries = planBoundaries(60_000, 30_000, [{ startMs: 1_000, endMs: 1_200 }]);
    expect(boundaries[0]?.endMs).toBe(30_000);
  });
});

describe('storage keys', () => {
  it('produces unguessable keys with a readable suffix', () => {
    const a = buildStorageKey('uploads', 'My Video.mp4');
    const b = buildStorageKey('uploads', 'My Video.mp4');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^uploads\/\d{4}-\d{2}\/[0-9a-f]{32}\/My_Video\.mp4$/);
  });

  it('strips traversal attempts out of the filename', () => {
    const key = buildStorageKey('uploads', '../../etc/passwd');
    expect(key).not.toContain('..');
    expect(() => assertSafeStorageKey(key)).not.toThrow();
  });

  it('rejects unsafe keys', () => {
    const codeOf = (key: string) => {
      try {
        assertSafeStorageKey(key);
        return 'NO_ERROR';
      } catch (error) {
        return error instanceof AppError ? error.code : 'OTHER';
      }
    };

    expect(codeOf('uploads/ok/file.mp4')).toBe('NO_ERROR');
    expect(codeOf('/etc/passwd')).toBe('VALIDATION_ERROR');
    expect(codeOf('uploads/../secret')).toBe('VALIDATION_ERROR');
    expect(codeOf('uploads\\windows')).toBe('VALIDATION_ERROR');
    expect(codeOf('')).toBe('VALIDATION_ERROR');
    expect(codeOf(`uploads/${'x'.repeat(2000)}`)).toBe('VALIDATION_ERROR');
  });
});
