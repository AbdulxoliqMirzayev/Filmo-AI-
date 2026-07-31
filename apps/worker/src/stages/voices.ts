import { AppError, getVoicePreset, planAlignment, overflowRatio } from '@filmo/shared';
import { adjustTempo, buildDubTrack, probeDurationMs, toPlacedSegments } from '@filmo/media';
import { buildSpeechInstructions, resolveTtsCapability } from '@filmo/providers';
import type { JobContext } from '../context.js';
import { recordUsage } from '../lib/job-state.js';

/**
 * GENERATING_VOICES.
 *
 * One TTS call per segment, using the voice bound to that segment's speaker —
 * which is why a speaker sounds like the same person for the whole video rather
 * than changing timbre every line.
 *
 * Calls are issued with bounded concurrency: enough to keep latency reasonable,
 * few enough that we do not trip provider rate limits on a long clip.
 */
const TTS_CONCURRENCY = 4;

export async function generateVoicesStage(context: JobContext): Promise<void> {
  const project = await context.prisma.project.findUniqueOrThrow({
    where: { id: context.projectId },
    select: { targetLanguage: true },
  });

  const capability = resolveTtsCapability(project.targetLanguage, context.providers);
  if (capability === 'disabled') {
    throw new AppError('LANGUAGE_NOT_SUPPORTED', 'Target language has no usable voice', {
      details: { targetLanguage: project.targetLanguage },
    });
  }

  const segments = await context.prisma.transcriptSegment.findMany({
    where: { projectId: context.projectId },
    orderBy: { index: 'asc' },
    include: { translation: true, speaker: true },
  });

  const speakable = segments.filter(
    (segment) => (segment.translation?.translatedText ?? '').trim().length > 0,
  );

  if (speakable.length === 0) {
    throw new AppError('TTS_FAILED', 'No translated text available to synthesise');
  }

  const outputDir = await context.workspace.dir('tts');
  const instructions = buildSpeechInstructions({
    language: project.targetLanguage,
    experimental: capability === 'experimental',
  });

  const ttsPaths: Record<string, string> = {};
  const ttsDurations: Record<string, number> = {};
  let completed = 0;

  // Simple bounded worker pool — no dependency, and cancellation is respected
  // between items so a cancel takes effect within one segment.
  const queue = [...speakable];
  const workers = Array.from({ length: Math.min(TTS_CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const segment = queue.shift();
      if (!segment) return;
      if (context.signal.aborted) throw new AppError('JOB_CANCELLED', 'Cancelled during synthesis');

      const voiceId = segment.speaker?.voiceId ?? 'openai:marin';
      const preset = getVoicePreset(voiceId);
      if (!preset) {
        throw new AppError('TTS_FAILED', 'Speaker is bound to an unknown voice', {
          details: { voiceId },
        });
      }

      const outputPath = `${outputDir}/${segment.id}.wav`;
      const result = await context.providers.speech.synthesize({
        text: segment.translation?.translatedText ?? '',
        voice: preset.providerVoiceId,
        language: project.targetLanguage,
        instructions,
        outputPath,
        signal: context.signal,
      });

      ttsPaths[segment.id] = result.path;
      ttsDurations[segment.id] = await probeDurationMs(result.path);

      await recordUsage(context.prisma, {
        userId: context.userId,
        projectId: context.projectId,
        sample: result.usage,
      });

      completed += 1;
      await context.reportProgress('GENERATING_VOICES', completed / speakable.length);
    }
  });

  await Promise.all(workers);

  context.state.ttsPaths = ttsPaths;
  context.state.ttsDurations = ttsDurations;

  context.metrics.count('tts.segments', speakable.length, {
    language: project.targetLanguage,
    capability,
  });
  context.logger.info('voices generated', { segments: speakable.length, capability });
}

/**
 * ALIGNING_AUDIO.
 *
 * Places every synthesised line back at its ORIGINAL timestamp, correcting
 * tempo only within a safe window (0.75x–1.35x) and never touching pitch.
 * Lines that still do not fit are flagged as overflow rather than being
 * squeezed into unintelligibility — and the result page tells the user.
 */
export async function alignAudioStage(context: JobContext): Promise<void> {
  const { ttsPaths, ttsDurations, durationMs } = context.state;

  if (!ttsPaths || !ttsDurations) {
    throw new AppError('ALIGNMENT_FAILED', 'No synthesised audio to align');
  }

  const segments = await context.prisma.transcriptSegment.findMany({
    where: { projectId: context.projectId, id: { in: Object.keys(ttsPaths) } },
    orderBy: { index: 'asc' },
    select: { id: true, startMs: true, endMs: true },
  });

  const plan = planAlignment(segments, ttsDurations);
  const adjustedDir = await context.workspace.dir('aligned');
  const adjustedPaths: Record<string, string> = {};

  for (const [index, item] of plan.entries()) {
    if (context.signal.aborted) throw new AppError('JOB_CANCELLED', 'Cancelled during alignment');

    const sourcePath = ttsPaths[item.segmentId];
    if (!sourcePath) continue;

    if (Math.abs(item.tempoFactor - 1) < 0.01) {
      adjustedPaths[item.segmentId] = sourcePath;
    } else {
      const target = `${adjustedDir}/${item.segmentId}.wav`;
      await adjustTempo(sourcePath, target, item.tempoFactor, { signal: context.signal });
      adjustedPaths[item.segmentId] = target;
    }

    await context.prisma.transcriptSegment.update({
      where: { id: item.segmentId },
      data: {
        ttsDurationMs: item.ttsDurationMs,
        tempoFactor: item.tempoFactor,
        overflow: item.overflow,
      },
    });

    await context.reportProgress('ALIGNING_AUDIO', (index + 1) / plan.length);
  }

  const dubTrackPath = context.workspace.file('dub-track.wav');
  const timelineMs = durationMs ?? Math.max(...plan.map((p) => p.startMs + p.adjustedDurationMs), 1_000);

  await buildDubTrack(
    toPlacedSegments(plan, (id) => adjustedPaths[id]),
    dubTrackPath,
    timelineMs,
    { tempDir: adjustedDir, signal: context.signal },
  );

  context.state.dubTrackPath = dubTrackPath;
  context.state.overflowRatio = overflowRatio(plan);

  context.metrics.gauge('alignment.overflow_ratio', context.state.overflowRatio, {
    projectId: context.projectId,
  });
  context.logger.info('dub track assembled', {
    segments: plan.length,
    overflowRatio: Number(context.state.overflowRatio.toFixed(3)),
    timelineMs,
  });
}
