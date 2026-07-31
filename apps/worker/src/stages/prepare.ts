import { AppError, assertProbe } from '@filmo/shared';
import { extractAudio, probeMedia } from '@filmo/media';
import type { JobContext } from '../context.js';

/**
 * VALIDATING — download the upload and interrogate it with ffprobe.
 *
 * This is the authoritative gate. Everything the client told us (MIME type,
 * filename, duration) was a hint; here we decode the real file. A "video.mp4"
 * that is actually a 4 GB zip, a 12-minute clip, or a silent screen recording
 * is rejected right here, before we spend a cent on a provider call.
 */
export async function validateStage(context: JobContext): Promise<void> {
  const asset = await context.prisma.mediaAsset.findFirst({
    where: { projectId: context.projectId, kind: 'ORIGINAL_VIDEO', deletedAt: null },
  });
  if (!asset) throw new AppError('NOT_FOUND', 'Original video asset is missing');

  const videoPath = context.workspace.file('original.bin');
  await context.storage.getToFile(asset.storageKey, videoPath);
  await context.reportProgress('VALIDATING', 0.4);

  const probe = await probeMedia(videoPath);

  assertProbe(probe, {
    maxDurationSeconds: context.env.MAX_VIDEO_DURATION_SECONDS,
    maxBytes: context.env.MAX_UPLOAD_BYTES,
  });

  await context.prisma.mediaAsset.update({
    where: { id: asset.id },
    data: {
      durationMs: probe.durationMs,
      container: probe.container,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      sizeBytes: BigInt(probe.sizeBytes),
    },
  });

  await context.prisma.project.update({
    where: { id: context.projectId },
    data: { durationMs: probe.durationMs },
  });

  context.state.videoPath = videoPath;
  context.state.durationMs = probe.durationMs;
  context.state.sourceVideoCodec = probe.videoCodec;

  context.logger.info('media validated', {
    durationMs: probe.durationMs,
    container: probe.container,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
  });
}

/**
 * EXTRACTING_AUDIO — decode the audio track to mono 24 kHz WAV.
 *
 * Idempotent: if a previous run already uploaded the extracted audio, we pull
 * that instead of re-decoding.
 */
export async function extractAudioStage(context: JobContext): Promise<void> {
  const existing = await context.prisma.mediaAsset.findFirst({
    where: { projectId: context.projectId, kind: 'EXTRACTED_AUDIO', deletedAt: null },
  });

  const audioPath = context.workspace.file('audio.wav');

  if (existing && (await context.storage.exists(existing.storageKey))) {
    await context.storage.getToFile(existing.storageKey, audioPath);
    context.state.audioPath = audioPath;
    context.logger.info('reused extracted audio', { storageKey: existing.storageKey });
    return;
  }

  if (!context.state.videoPath) {
    throw new AppError('AUDIO_EXTRACTION_FAILED', 'No source video available');
  }

  const result = await extractAudio(context.state.videoPath, audioPath, {
    signal: context.signal,
    ...(context.state.durationMs ? { totalMs: context.state.durationMs } : {}),
    onProgress: (ratio) => {
      void context.reportProgress('EXTRACTING_AUDIO', ratio);
    },
  });

  context.state.audioPath = result.path;

  // Persist the WAV so a retry after a crash skips the decode entirely.
  const storageKey = `projects/${context.projectId}/audio.wav`;
  const stored = await context.storage.putFile(storageKey, result.path, 'audio/wav');

  await context.prisma.mediaAsset.upsert({
    where: { projectId_kind: { projectId: context.projectId, kind: 'EXTRACTED_AUDIO' } },
    create: {
      projectId: context.projectId,
      kind: 'EXTRACTED_AUDIO',
      storageKey,
      contentType: 'audio/wav',
      sizeBytes: BigInt(stored.sizeBytes),
      durationMs: result.durationMs,
    },
    update: {
      storageKey,
      sizeBytes: BigInt(stored.sizeBytes),
      durationMs: result.durationMs,
      deletedAt: null,
    },
  });

  context.logger.info('audio extracted', { durationMs: result.durationMs });
}
