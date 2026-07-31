import type { Logger } from './logger.js';

/**
 * Lightweight observability primitives.
 *
 * The MVP ships metrics as structured log lines (`metric: true`) rather than a
 * Prometheus server — Railway/Vercel log drains can already aggregate them, and
 * it keeps the deploy surface small. `MetricSink` is the seam for swapping in
 * StatsD/OTel later without touching call sites.
 */

export type MetricTags = Record<string, string | number | boolean | undefined>;

export type MetricSink = {
  timing(name: string, ms: number, tags?: MetricTags): void;
  count(name: string, value?: number, tags?: MetricTags): void;
  gauge(name: string, value: number, tags?: MetricTags): void;
};

export function createLogMetrics(logger: Logger): MetricSink {
  return {
    timing(name, ms, tags) {
      logger.info('metric', { metric: true, type: 'timing', name, ms: Math.round(ms), ...tags });
    },
    count(name, value = 1, tags) {
      logger.info('metric', { metric: true, type: 'count', name, value, ...tags });
    },
    gauge(name, value, tags) {
      logger.info('metric', { metric: true, type: 'gauge', name, value, ...tags });
    },
  };
}

export const noopMetrics: MetricSink = {
  timing: () => {},
  count: () => {},
  gauge: () => {},
};

/** Time an async operation and emit a timing metric with a success/failure tag. */
export async function timed<T>(
  metrics: MetricSink,
  name: string,
  tags: MetricTags,
  fn: () => Promise<T>,
): Promise<T> {
  const start = Date.now();
  try {
    const result = await fn();
    metrics.timing(name, Date.now() - start, { ...tags, outcome: 'success' });
    return result;
  } catch (error) {
    metrics.timing(name, Date.now() - start, { ...tags, outcome: 'failure' });
    throw error;
  }
}

/**
 * Provider usage recorded per job stage so cost is attributable.
 * Prices are configuration, not truth — they are labelled `estimated` everywhere
 * they surface, and default to 0 when unknown.
 */
export type UsageSample = {
  provider: string;
  model: string;
  operation: 'transcription' | 'diarization' | 'translation' | 'tts';
  inputTokens?: number;
  outputTokens?: number;
  audioSeconds?: number;
  characters?: number;
  latencyMs: number;
};

/**
 * Rough USD rates used only to produce an *estimated* cost column in the admin
 * view. Override via `UsageEstimator` if you track real invoices.
 */
export type PriceTable = {
  perInputToken: number;
  perOutputToken: number;
  perAudioSecond: number;
  perCharacter: number;
};

export const DEFAULT_PRICES: Record<UsageSample['operation'], PriceTable> = {
  transcription: { perInputToken: 0, perOutputToken: 0, perAudioSecond: 0.0001, perCharacter: 0 },
  diarization: { perInputToken: 0, perOutputToken: 0, perAudioSecond: 0.0001, perCharacter: 0 },
  translation: {
    perInputToken: 0.00000125,
    perOutputToken: 0.00001,
    perAudioSecond: 0,
    perCharacter: 0,
  },
  tts: { perInputToken: 0, perOutputToken: 0, perAudioSecond: 0, perCharacter: 0.000015 },
};

export function estimateCostUsd(
  sample: UsageSample,
  prices: Record<UsageSample['operation'], PriceTable> = DEFAULT_PRICES,
): number {
  const table = prices[sample.operation];
  if (!table) return 0;
  const cost =
    (sample.inputTokens ?? 0) * table.perInputToken +
    (sample.outputTokens ?? 0) * table.perOutputToken +
    (sample.audioSeconds ?? 0) * table.perAudioSecond +
    (sample.characters ?? 0) * table.perCharacter;
  return Number(cost.toFixed(6));
}
