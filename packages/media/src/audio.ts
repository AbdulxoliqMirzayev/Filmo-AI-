import { stat } from 'node:fs/promises';
import path from 'node:path';
import { AUDIO, AppError, clampTempo, type AlignmentPlan } from '@filmo/shared';
import { runFfmpeg } from './ffmpeg.js';
import { detectSilence, probeDurationMs } from './probe.js';

/**
 * All audio manipulation for the dubbing pipeline.
 *
 * Design notes:
 *  - Everything intermediate is mono 24 kHz WAV. It is the TTS output format,
 *    it is lossless, and it means we never re-encode until the final mux.
 *  - Tempo is changed with `atempo`, which preserves pitch. We never change the
 *    sample rate to "speed up" audio — that would make everyone sound like a
 *    chipmunk, which is exactly the artefact users notice first.
 */

export type ExtractAudioOptions = {
  sampleRate?: number;
  channels?: number;
  onProgress?: (ratio: number) => void;
  totalMs?: number;
  signal?: AbortSignal;
};

/** Pull the audio track out of a video into mono WAV. */
export async function extractAudio(
  inputPath: string,
  outputPath: string,
  options: ExtractAudioOptions = {},
): Promise<{ path: string; durationMs: number }> {
  const sampleRate = options.sampleRate ?? AUDIO.sampleRate;
  const channels = options.channels ?? AUDIO.channels;

  try {
    await runFfmpeg(
      [
        '-i',
        inputPath,
        '-vn',
        '-acodec',
        'pcm_s16le',
        '-ar',
        String(sampleRate),
        '-ac',
        String(channels),
        outputPath,
      ],
      {
        timeoutMs: 10 * 60 * 1000,
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        ...(options.totalMs ? { totalMs: options.totalMs } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      },
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'JOB_CANCELLED') throw error;
    throw new AppError('AUDIO_EXTRACTION_FAILED', 'Could not extract the audio track', {
      cause: error,
    });
  }

  return { path: outputPath, durationMs: await probeDurationMs(outputPath) };
}

export type AudioChunk = {
  index: number;
  path: string;
  startMs: number;
  endMs: number;
};

/**
 * Split audio into provider-sized chunks.
 *
 * We only split when the file actually exceeds the provider limit, and we
 * prefer a silence boundary near the ideal cut point so a chunk never ends
 * mid-word. If no silence is found we fall back to a hard cut — a slightly
 * clipped word beats a failed job.
 */
export async function chunkAudio(
  inputPath: string,
  outputDir: string,
  options: { maxBytes?: number; maxChunkMs?: number; signal?: AbortSignal } = {},
): Promise<AudioChunk[]> {
  const maxBytes = options.maxBytes ?? AUDIO.maxChunkBytes;
  const maxChunkMs = options.maxChunkMs ?? AUDIO.maxChunkMs;

  const [{ size }, durationMs] = await Promise.all([stat(inputPath), probeDurationMs(inputPath)]);

  if (size <= maxBytes && durationMs <= maxChunkMs) {
    return [{ index: 0, path: inputPath, startMs: 0, endMs: durationMs }];
  }

  // Bytes are linear in a PCM WAV, so this ratio is accurate rather than a guess.
  const bytesPerMs = size / Math.max(1, durationMs);
  const targetChunkMs = Math.min(maxChunkMs, Math.floor((maxBytes * 0.9) / bytesPerMs));

  const silences = await detectSilence(inputPath).catch(() => []);
  const boundaries = planBoundaries(durationMs, targetChunkMs, silences);

  const chunks: AudioChunk[] = [];
  for (const [index, boundary] of boundaries.entries()) {
    const chunkPath = path.join(outputDir, `chunk-${String(index).padStart(3, '0')}.wav`);
    await runFfmpeg(
      [
        '-i',
        inputPath,
        '-ss',
        msToTimestamp(boundary.startMs),
        '-to',
        msToTimestamp(boundary.endMs),
        '-acodec',
        'pcm_s16le',
        '-ar',
        String(AUDIO.sampleRate),
        '-ac',
        String(AUDIO.channels),
        chunkPath,
      ],
      { timeoutMs: 5 * 60 * 1000, ...(options.signal ? { signal: options.signal } : {}) },
    );
    chunks.push({ index, path: chunkPath, startMs: boundary.startMs, endMs: boundary.endMs });
  }

  return chunks;
}

/** Exported for unit testing — the boundary maths is the interesting bit. */
export function planBoundaries(
  durationMs: number,
  targetChunkMs: number,
  silences: { startMs: number; endMs: number }[],
): { startMs: number; endMs: number }[] {
  const boundaries: { startMs: number; endMs: number }[] = [];
  const tolerance = Math.max(2_000, Math.round(targetChunkMs * 0.2));
  let cursor = 0;

  while (cursor < durationMs) {
    const ideal = cursor + targetChunkMs;
    if (ideal >= durationMs) {
      boundaries.push({ startMs: cursor, endMs: durationMs });
      break;
    }

    // Prefer the middle of a silent window within `tolerance` of the ideal cut.
    const candidate = silences
      .map((s) => Math.round((s.startMs + s.endMs) / 2))
      .filter((mid) => mid > cursor + targetChunkMs * 0.5 && Math.abs(mid - ideal) <= tolerance)
      .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];

    const end = candidate ?? ideal;
    boundaries.push({ startMs: cursor, endMs: end });
    cursor = end;
  }

  return boundaries;
}

/**
 * Change speed without changing pitch.
 *
 * `atempo` only accepts 0.5–2.0 per filter instance, so larger factors are
 * chained. Our safe window is far narrower than that anyway (0.75–1.35), but
 * the chaining keeps the helper honest if the window is ever widened.
 */
export function buildAtempoChain(factor: number): string {
  const safe = clampTempo(factor);
  if (Math.abs(safe - 1) < 0.005) return 'anull';

  const stages: number[] = [];
  let remaining = safe;
  while (remaining > 2) {
    stages.push(2);
    remaining /= 2;
  }
  while (remaining < 0.5) {
    stages.push(0.5);
    remaining /= 0.5;
  }
  stages.push(Number(remaining.toFixed(4)));
  return stages.map((s) => `atempo=${s}`).join(',');
}

export async function adjustTempo(
  inputPath: string,
  outputPath: string,
  factor: number,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  await runFfmpeg(
    [
      '-i',
      inputPath,
      '-filter:a',
      buildAtempoChain(factor),
      '-acodec',
      'pcm_s16le',
      '-ar',
      String(AUDIO.sampleRate),
      '-ac',
      String(AUDIO.channels),
      outputPath,
    ],
    { timeoutMs: 2 * 60 * 1000, ...(options.signal ? { signal: options.signal } : {}) },
  );
  return outputPath;
}

export type PlacedSegment = {
  path: string;
  startMs: number;
};

/**
 * Lay dubbed lines onto a silent timeline at their original timestamps.
 *
 * Implemented with `adelay` + `amix` in a single ffmpeg invocation, so the
 * whole dub track is produced in one pass instead of N concat steps.
 * Inputs are batched because a filter graph with hundreds of inputs both hits
 * argv limits and gets slow.
 */
export async function buildDubTrack(
  segments: PlacedSegment[],
  outputPath: string,
  totalDurationMs: number,
  options: { batchSize?: number; tempDir?: string; signal?: AbortSignal } = {},
): Promise<string> {
  if (segments.length === 0) {
    await renderSilence(outputPath, totalDurationMs, options);
    return outputPath;
  }

  const batchSize = options.batchSize ?? 32;
  if (segments.length <= batchSize) {
    await mixBatch(segments, outputPath, totalDurationMs, options);
    return outputPath;
  }

  const tempDir = options.tempDir ?? path.dirname(outputPath);
  const partials: string[] = [];

  for (let i = 0; i < segments.length; i += batchSize) {
    const batch = segments.slice(i, i + batchSize);
    const partialPath = path.join(tempDir, `dub-part-${String(i).padStart(4, '0')}.wav`);
    await mixBatch(batch, partialPath, totalDurationMs, options);
    partials.push(partialPath);
  }

  await mixBatch(
    partials.map((p) => ({ path: p, startMs: 0 })),
    outputPath,
    totalDurationMs,
    options,
  );
  return outputPath;
}

async function mixBatch(
  segments: PlacedSegment[],
  outputPath: string,
  totalDurationMs: number,
  options: { signal?: AbortSignal },
): Promise<void> {
  const args: string[] = [];
  const filters: string[] = [];

  for (const [index, segment] of segments.entries()) {
    args.push('-i', segment.path);
    const delay = Math.max(0, Math.round(segment.startMs));
    filters.push(`[${index}:a]adelay=${delay}|${delay},apad[s${index}]`);
  }

  const labels = segments.map((_, i) => `[s${i}]`).join('');
  // `normalize=0` keeps each line at its recorded level; the default would
  // divide amplitude by the input count and make everything inaudible.
  filters.push(
    `${labels}amix=inputs=${segments.length}:duration=longest:normalize=0[mixed]`,
    `[mixed]atrim=0:${(totalDurationMs / 1000).toFixed(3)},asetpts=N/SR/TB[out]`,
  );

  try {
    await runFfmpeg(
      [
        ...args,
        '-filter_complex',
        filters.join(';'),
        '-map',
        '[out]',
        '-acodec',
        'pcm_s16le',
        '-ar',
        String(AUDIO.sampleRate),
        '-ac',
        String(AUDIO.channels),
        outputPath,
      ],
      { timeoutMs: 10 * 60 * 1000, ...(options.signal ? { signal: options.signal } : {}) },
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'JOB_CANCELLED') throw error;
    throw new AppError('ALIGNMENT_FAILED', 'Could not assemble the dub track', { cause: error });
  }
}

export async function renderSilence(
  outputPath: string,
  durationMs: number,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  await runFfmpeg(
    [
      '-f',
      'lavfi',
      '-i',
      `anullsrc=channel_layout=mono:sample_rate=${AUDIO.sampleRate}`,
      '-t',
      (Math.max(1, durationMs) / 1000).toFixed(3),
      '-acodec',
      'pcm_s16le',
      outputPath,
    ],
    { timeoutMs: 60_000, ...(options.signal ? { signal: options.signal } : {}) },
  );
  return outputPath;
}

/**
 * Mix the dub track over the original audio, ducking the original underneath
 * the dialogue.
 *
 * HONEST LIMITATION: `sidechaincompress` ducks the *whole* original track,
 * including the original speech. Without a vocal-separation model we cannot
 * remove the original dialogue — we can only push it down. The UI says so
 * rather than claiming a clean dialogue replacement.
 */
export async function mixWithBackground(
  dubTrackPath: string,
  originalAudioPath: string,
  outputPath: string,
  options: { duckingDb?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const duckingDb = options.duckingDb ?? AUDIO.duckingDb;
  // Ratio/threshold chosen so background music stays audible between lines but
  // never competes with the dub.
  const filter = [
    `[1:a]volume=${duckingDb}dB[bg]`,
    `[bg][0:a]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=${AUDIO.duckFadeMs}[ducked]`,
    `[ducked][0:a]amix=inputs=2:duration=first:normalize=0[out]`,
  ].join(';');

  try {
    await runFfmpeg(
      [
        '-i',
        dubTrackPath,
        '-i',
        originalAudioPath,
        '-filter_complex',
        filter,
        '-map',
        '[out]',
        '-acodec',
        'pcm_s16le',
        '-ar',
        String(AUDIO.sampleRate),
        '-ac',
        String(AUDIO.channels),
        outputPath,
      ],
      { timeoutMs: 10 * 60 * 1000, ...(options.signal ? { signal: options.signal } : {}) },
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'JOB_CANCELLED') throw error;
    throw new AppError('MIXING_FAILED', 'Could not mix the dub with the background', {
      cause: error,
    });
  }

  return outputPath;
}

/** Convert an alignment plan into the placement list `buildDubTrack` expects. */
export function toPlacedSegments(
  plan: AlignmentPlan[],
  pathForSegment: (segmentId: string) => string | undefined,
): PlacedSegment[] {
  const placed: PlacedSegment[] = [];
  for (const item of plan) {
    const filePath = pathForSegment(item.segmentId);
    if (!filePath) continue;
    placed.push({ path: filePath, startMs: item.startMs });
  }
  return placed;
}

export function msToTimestamp(ms: number): string {
  const total = Math.max(0, ms);
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1_000);
  const millis = Math.floor(total % 1_000);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`;
}
