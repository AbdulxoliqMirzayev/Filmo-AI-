import { stat } from 'node:fs/promises';
import { AppError, type MediaProbe } from '@filmo/shared';
import { runFfmpeg, runFfprobe } from './ffmpeg.js';

/**
 * Authoritative media inspection.
 *
 * The client's Content-Type header and filename are hints. THIS is the check
 * that decides whether a file is a real, decodable video of an acceptable
 * length — a `.mp4` that is actually a zip bomb dies here.
 */

type FfprobeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
};

type FfprobeOutput = {
  streams?: FfprobeStream[];
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
};

export async function probeMedia(filePath: string): Promise<MediaProbe> {
  let result;
  try {
    result = await runFfprobe(
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-i',
        filePath,
      ],
      { timeoutMs: 60_000 },
    );
  } catch (error) {
    throw new AppError('CORRUPT_MEDIA', 'File could not be probed as media', { cause: error });
  }

  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(result.stdout) as FfprobeOutput;
  } catch (error) {
    throw new AppError('CORRUPT_MEDIA', 'ffprobe returned unreadable output', { cause: error });
  }

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const sizeBytes = Number(parsed.format?.size ?? 0) || (await fileSize(filePath));
  const durationSeconds = Number(parsed.format?.duration ?? videoStream?.duration ?? audioStream?.duration ?? 0);

  return {
    durationMs: Number.isFinite(durationSeconds) ? Math.round(durationSeconds * 1000) : 0,
    container: parsed.format?.format_name ?? 'unknown',
    videoCodec: videoStream?.codec_name ?? null,
    audioCodec: audioStream?.codec_name ?? null,
    width: videoStream?.width ?? null,
    height: videoStream?.height ?? null,
    frameRate: parseFrameRate(videoStream?.r_frame_rate ?? videoStream?.avg_frame_rate),
    // An image file decodes as a "video" stream with no duration — requiring a
    // positive duration in assertProbe is what keeps those out.
    hasVideo: videoStream !== undefined,
    hasAudio: audioStream !== undefined,
    sizeBytes,
    bitrate: Number(parsed.format?.bit_rate ?? 0) || null,
  };
}

async function fileSize(filePath: string): Promise<number> {
  try {
    const stats = await stat(filePath);
    return stats.size;
  } catch {
    return 0;
  }
}

function parseFrameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [num, den] = value.split('/').map(Number);
  if (!num || !den) return null;
  const fps = num / den;
  return Number.isFinite(fps) && fps > 0 ? Math.round(fps * 100) / 100 : null;
}

/** Measure the duration of a generated audio file (used to plan alignment). */
export async function probeDurationMs(filePath: string): Promise<number> {
  const result = await runFfprobe(
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      '-i',
      filePath,
    ],
    { timeoutMs: 30_000 },
  );
  const seconds = Number(result.stdout.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new AppError('ALIGNMENT_FAILED', 'Could not measure audio duration');
  }
  return Math.round(seconds * 1000);
}

export type SilenceWindow = { startMs: number; endMs: number };

/**
 * Find silent windows with ffmpeg's `silencedetect`. Used to pick chunk
 * boundaries that fall between sentences rather than mid-word.
 */
export async function detectSilence(
  filePath: string,
  options: { noiseDb?: number; minDurationSec?: number } = {},
): Promise<SilenceWindow[]> {
  const noise = options.noiseDb ?? -35;
  const minDuration = options.minDurationSec ?? 0.4;

  const result = await runFfmpeg(
    ['-i', filePath, '-af', `silencedetect=noise=${noise}dB:d=${minDuration}`, '-f', 'null', '-'],
    { timeoutMs: 5 * 60 * 1000 },
  );

  const windows: SilenceWindow[] = [];
  let pendingStart: number | null = null;

  for (const line of result.stderr.split('\n')) {
    const startMatch = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (startMatch?.[1]) {
      pendingStart = Math.max(0, Math.round(Number(startMatch[1]) * 1000));
      continue;
    }
    const endMatch = /silence_end:\s*([\d.]+)/.exec(line);
    if (endMatch?.[1] && pendingStart !== null) {
      windows.push({ startMs: pendingStart, endMs: Math.round(Number(endMatch[1]) * 1000) });
      pendingStart = null;
    }
  }

  return windows;
}
