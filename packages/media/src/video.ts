import { AppError } from '@filmo/shared';
import { runFfmpeg } from './ffmpeg.js';

/**
 * Final assembly: replace the audio track of the original video with the dub.
 *
 * The video stream is copied, never re-encoded — it is bit-identical to the
 * upload, the render takes seconds instead of minutes, and there is no
 * generational quality loss. Only when the source codec is not web-friendly do
 * we transcode.
 */

/** Codecs that play in every modern browser without transcoding. */
const WEB_SAFE_VIDEO_CODECS = new Set(['h264', 'hevc', 'vp9', 'av1']);

export type MuxOptions = {
  /** Video codec reported by ffprobe; decides copy vs transcode. */
  sourceVideoCodec?: string | null;
  onProgress?: (ratio: number) => void;
  totalMs?: number;
  signal?: AbortSignal;
};

export async function muxDubbedVideo(
  videoPath: string,
  audioPath: string,
  outputPath: string,
  options: MuxOptions = {},
): Promise<string> {
  const canCopyVideo = WEB_SAFE_VIDEO_CODECS.has((options.sourceVideoCodec ?? '').toLowerCase());

  const videoArgs = canCopyVideo
    ? ['-c:v', 'copy']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p'];

  try {
    await runFfmpeg(
      [
        '-i',
        videoPath,
        '-i',
        audioPath,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        ...videoArgs,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        // Cut at the shorter stream so a 1-frame mismatch cannot leave a
        // trailing black frame or silent tail.
        '-shortest',
        // Required for progressive playback / streaming from object storage.
        '-movflags',
        '+faststart',
        outputPath,
      ],
      {
        timeoutMs: 20 * 60 * 1000,
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        ...(options.totalMs ? { totalMs: options.totalMs } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      },
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'JOB_CANCELLED') throw error;
    throw new AppError('RENDER_FAILED', 'Could not render the dubbed video', { cause: error });
  }

  return outputPath;
}

/** Grab a poster frame for the dashboard card. */
export async function extractThumbnail(
  videoPath: string,
  outputPath: string,
  options: { atMs?: number; width?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const atMs = options.atMs ?? 1_000;
  const width = options.width ?? 640;

  await runFfmpeg(
    [
      '-ss',
      (atMs / 1000).toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      `scale=${width}:-2`,
      '-q:v',
      '4',
      outputPath,
    ],
    { timeoutMs: 60_000, ...(options.signal ? { signal: options.signal } : {}) },
  );

  return outputPath;
}

/**
 * Generate a tiny test clip. Used by the worker smoke test so CI can exercise
 * the real FFmpeg pipeline without committing a binary fixture.
 */
export async function generateTestVideo(
  outputPath: string,
  options: { durationSec?: number; withAudio?: boolean } = {},
): Promise<string> {
  const duration = options.durationSec ?? 3;
  const withAudio = options.withAudio ?? true;

  const args = [
    '-f',
    'lavfi',
    '-i',
    `testsrc=size=320x240:rate=15:duration=${duration}`,
    ...(withAudio
      ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${duration}:sample_rate=44100`]
      : []),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    ...(withAudio ? ['-c:a', 'aac', '-shortest'] : ['-an']),
    outputPath,
  ];

  await runFfmpeg(args, { timeoutMs: 2 * 60 * 1000 });
  return outputPath;
}
