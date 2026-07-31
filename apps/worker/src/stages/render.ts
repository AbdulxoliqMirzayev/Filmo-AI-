import { stat } from 'node:fs/promises';
import { AppError } from '@filmo/shared';
import { extractThumbnail, mixWithBackground, muxDubbedVideo } from '@filmo/media';
import type { JobContext } from '../context.js';

/**
 * MIXING.
 *
 * The dub goes on top; the ORIGINAL audio stays underneath as a background bed,
 * ducked while dialogue plays.
 *
 * HONEST LIMITATION, stated here because it matters: without a vocal-separation
 * model we cannot remove the original speech — only push it down. So the result
 * keeps the room tone, music and effects (good) and a quiet trace of the
 * original voice (a trade-off). The UI says exactly this rather than claiming a
 * clean dialogue replacement.
 */
export async function mixStage(context: JobContext): Promise<void> {
  const { dubTrackPath, audioPath } = context.state;
  if (!dubTrackPath) throw new AppError('MIXING_FAILED', 'No dub track to mix');

  const outputPath = context.workspace.file('mixed.wav');

  if (!audioPath) {
    // No original audio to preserve — the dub alone becomes the track.
    context.state.mixedAudioPath = dubTrackPath;
    context.logger.warn('mixing without background: original audio unavailable');
    return;
  }

  await mixWithBackground(dubTrackPath, audioPath, outputPath, {
    duckingDb: -14,
    signal: context.signal,
  });

  context.state.mixedAudioPath = outputPath;
  await context.reportProgress('MIXING', 1);
  context.logger.info('audio mixed with ducked background');
}

/**
 * RENDERING_VIDEO — mux the mixed audio onto the original video stream.
 *
 * The video stream is copied when its codec is already web-safe, so the render
 * is fast and lossless. Only exotic codecs are re-encoded.
 */
export async function renderStage(context: JobContext): Promise<void> {
  const { videoPath, mixedAudioPath, durationMs, sourceVideoCodec } = context.state;

  if (!videoPath) throw new AppError('RENDER_FAILED', 'No source video available');
  if (!mixedAudioPath) throw new AppError('RENDER_FAILED', 'No mixed audio available');

  const outputPath = context.workspace.file('dubbed.mp4');

  await muxDubbedVideo(videoPath, mixedAudioPath, outputPath, {
    sourceVideoCodec: sourceVideoCodec ?? null,
    ...(durationMs ? { totalMs: durationMs } : {}),
    onProgress: (ratio) => {
      void context.reportProgress('RENDERING_VIDEO', ratio);
    },
    signal: context.signal,
  });

  const stats = await stat(outputPath);
  if (stats.size === 0) throw new AppError('RENDER_FAILED', 'Render produced an empty file');

  context.state.dubbedVideoPath = outputPath;
  context.logger.info('video rendered', { sizeBytes: stats.size, copiedVideo: Boolean(sourceVideoCodec) });
}

/**
 * UPLOADING_RESULT — push the MP4 (and a poster frame) to object storage.
 *
 * Only the storage KEY is persisted. Download URLs are signed on demand with a
 * short TTL, so a leaked database row does not expose anyone's video.
 */
export async function uploadResultStage(context: JobContext): Promise<void> {
  const { dubbedVideoPath, videoPath } = context.state;
  if (!dubbedVideoPath) throw new AppError('STORAGE_FAILED', 'No rendered video to upload');

  const storageKey = `projects/${context.projectId}/dubbed.mp4`;
  const stored = await context.storage.putFile(storageKey, dubbedVideoPath, 'video/mp4');

  await context.prisma.mediaAsset.upsert({
    where: { projectId_kind: { projectId: context.projectId, kind: 'DUBBED_VIDEO' } },
    create: {
      projectId: context.projectId,
      kind: 'DUBBED_VIDEO',
      storageKey,
      contentType: 'video/mp4',
      sizeBytes: BigInt(stored.sizeBytes),
      durationMs: context.state.durationMs ?? null,
    },
    update: {
      storageKey,
      sizeBytes: BigInt(stored.sizeBytes),
      durationMs: context.state.durationMs ?? null,
      deletedAt: null,
    },
  });

  await context.reportProgress('UPLOADING_RESULT', 0.7);

  // A missing thumbnail is cosmetic — never fail a finished dub over it.
  if (videoPath) {
    try {
      const thumbPath = context.workspace.file('thumb.jpg');
      await extractThumbnail(videoPath, thumbPath, { signal: context.signal });
      const thumbKey = `projects/${context.projectId}/thumb.jpg`;
      const thumb = await context.storage.putFile(thumbKey, thumbPath, 'image/jpeg');

      await context.prisma.mediaAsset.upsert({
        where: { projectId_kind: { projectId: context.projectId, kind: 'THUMBNAIL' } },
        create: {
          projectId: context.projectId,
          kind: 'THUMBNAIL',
          storageKey: thumbKey,
          contentType: 'image/jpeg',
          sizeBytes: BigInt(thumb.sizeBytes),
        },
        update: { storageKey: thumbKey, sizeBytes: BigInt(thumb.sizeBytes), deletedAt: null },
      });
    } catch (error) {
      context.logger.warn('thumbnail generation failed', { err: error });
    }
  }

  context.logger.info('result uploaded', { storageKey, sizeBytes: stored.sizeBytes });
}
