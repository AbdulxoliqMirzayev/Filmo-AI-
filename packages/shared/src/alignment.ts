import type { TranscriptSegment } from './types.js';

/**
 * Timing model for fitting synthesised speech back into the original timeline.
 *
 * Two hard rules:
 *  1. Never stretch/shrink beyond a safe tempo window — past that, speech stops
 *     sounding human and users notice instantly.
 *  2. Never touch pitch. `atempo` in FFmpeg preserves pitch; changing playback
 *     rate would not.
 */

/** Below 0.75x speech drags; above 1.35x it turns into an auctioneer. */
export const MIN_TEMPO = 0.75;
export const MAX_TEMPO = 1.35;

/** A line may spill past its slot by this much before we call it an overflow. */
export const OVERFLOW_TOLERANCE_MS = 250;

export type AlignmentPlan = {
  segmentId: string;
  /** Where the dubbed line is placed on the timeline. */
  startMs: number;
  /** Original slot length (target). */
  slotMs: number;
  /** Raw TTS length before correction. */
  ttsDurationMs: number;
  /** Tempo we will ask FFmpeg for, clamped to the safe window. */
  tempoFactor: number;
  /** Length after applying `tempoFactor`. */
  adjustedDurationMs: number;
  /** True when the line still does not fit after safe correction. */
  overflow: boolean;
  /** Silence inserted after the line to reach the next segment. */
  padAfterMs: number;
};

export function clampTempo(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, factor));
}

/**
 * Rough character budget for a time slot, used to ask the translation model to
 * self-compress. Assumes ~14 characters/second of natural speech, which is a
 * reasonable cross-language average for conversational delivery.
 */
export function charBudgetForSlot(slotMs: number, charsPerSecond = 14): number {
  return Math.max(12, Math.round((slotMs / 1000) * charsPerSecond));
}

/**
 * Build the placement plan for a whole project.
 *
 * `ttsDurations` maps segment id -> measured duration of the synthesised audio.
 * Segments are placed at their ORIGINAL start time; when a line overruns into
 * the next slot we allow it to borrow any silent gap before the next segment
 * before declaring an overflow.
 */
export function planAlignment(
  segments: Pick<TranscriptSegment, 'id' | 'startMs' | 'endMs'>[],
  ttsDurations: Record<string, number>,
): AlignmentPlan[] {
  const ordered = [...segments].sort((a, b) => a.startMs - b.startMs);

  return ordered.map((segment, index) => {
    const next = ordered[index + 1];
    const slotMs = Math.max(1, segment.endMs - segment.startMs);
    const gapMs = next ? Math.max(0, next.startMs - segment.endMs) : Number.POSITIVE_INFINITY;

    // A line may use its own slot plus any silence before the next speaker.
    const availableMs = Number.isFinite(gapMs) ? slotMs + gapMs : slotMs + 2_000;
    const ttsDurationMs = Math.max(1, Math.round(ttsDurations[segment.id] ?? slotMs));

    const desiredTempo = ttsDurationMs / availableMs;
    const tempoFactor = desiredTempo > 1 ? clampTempo(desiredTempo) : 1;
    const adjustedDurationMs = Math.round(ttsDurationMs / tempoFactor);

    const overflow = adjustedDurationMs > availableMs + OVERFLOW_TOLERANCE_MS;
    const padAfterMs = Number.isFinite(gapMs)
      ? Math.max(0, slotMs + gapMs - adjustedDurationMs)
      : 0;

    return {
      segmentId: segment.id,
      startMs: segment.startMs,
      slotMs,
      ttsDurationMs,
      tempoFactor,
      adjustedDurationMs,
      overflow,
      padAfterMs,
    };
  });
}

/** Total timeline length implied by a plan (used to sanity-check the render). */
export function planDurationMs(plan: AlignmentPlan[]): number {
  return plan.reduce((max, p) => Math.max(max, p.startMs + p.adjustedDurationMs), 0);
}

/** Fraction of segments that could not be fitted — surfaced as a quality note. */
export function overflowRatio(plan: AlignmentPlan[]): number {
  if (plan.length === 0) return 0;
  return plan.filter((p) => p.overflow).length / plan.length;
}

/**
 * Merge segments that belong to the same speaker and sit within `gapMs` of each
 * other. Fewer, longer TTS requests sound far more natural than many clipped
 * one-word utterances, and it cuts provider calls dramatically.
 */
export function mergeAdjacentSegments(
  segments: TranscriptSegment[],
  gapMs = 400,
  maxDurationMs = 20_000,
): TranscriptSegment[] {
  const ordered = [...segments].sort((a, b) => a.startMs - b.startMs);
  const merged: TranscriptSegment[] = [];

  for (const segment of ordered) {
    const previous = merged[merged.length - 1];
    const canMerge =
      previous !== undefined &&
      previous.speakerId === segment.speakerId &&
      segment.startMs - previous.endMs <= gapMs &&
      segment.endMs - previous.startMs <= maxDurationMs;

    if (canMerge && previous) {
      previous.endMs = Math.max(previous.endMs, segment.endMs);
      previous.sourceText = `${previous.sourceText} ${segment.sourceText}`.trim();
      if (previous.confidence !== undefined && segment.confidence !== undefined) {
        previous.confidence = Math.min(previous.confidence, segment.confidence);
      }
    } else {
      merged.push({ ...segment });
    }
  }

  return merged;
}

/** Remove overlaps so two dubbed lines never talk over each other. */
export function normalizeSegments(segments: TranscriptSegment[]): TranscriptSegment[] {
  const ordered = [...segments]
    .filter((s) => s.endMs > s.startMs && s.sourceText.trim().length > 0)
    .sort((a, b) => a.startMs - b.startMs);

  for (let i = 1; i < ordered.length; i += 1) {
    const previous = ordered[i - 1];
    const current = ordered[i];
    if (!previous || !current) continue;
    if (current.startMs < previous.endMs) {
      const midpoint = Math.round((current.startMs + previous.endMs) / 2);
      previous.endMs = Math.max(previous.startMs + 1, midpoint);
      current.startMs = Math.max(previous.endMs, current.startMs);
    }
    if (current.endMs <= current.startMs) current.endMs = current.startMs + 1;
  }

  return ordered;
}
