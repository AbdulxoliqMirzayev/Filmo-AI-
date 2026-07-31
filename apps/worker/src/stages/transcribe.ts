import {
  AppError,
  assignVoices,
  buildSpeakerProfiles,
  mergeAdjacentSegments,
  normalizeSegments,
  type TranscriptSegment,
} from '@filmo/shared';
import { chunkAudio } from '@filmo/media';
import type { JobContext } from '../context.js';
import { recordUsage } from '../lib/job-state.js';

/**
 * TRANSCRIBING + DIARIZING.
 *
 * Both live in one file because they are one provider call in the common case:
 * the diarization model returns text AND speaker turns together, so splitting
 * them into two API calls would double the cost for no benefit. The pipeline
 * still reports two stages, because that is what the user sees and understands.
 *
 * Chunking: a file that exceeds the provider's size limit is split on silence
 * boundaries, each chunk is transcribed with a time offset, and the results are
 * concatenated back onto one timeline.
 */
export async function transcribeStage(context: JobContext): Promise<void> {
  const existing = await context.prisma.transcriptSegment.count({
    where: { projectId: context.projectId },
  });
  if (existing > 0) {
    context.logger.info('reusing existing transcript', { segments: existing });
    return;
  }

  if (!context.state.audioPath) {
    throw new AppError('TRANSCRIPTION_FAILED', 'No extracted audio available');
  }

  const project = await context.prisma.project.findUniqueOrThrow({
    where: { id: context.projectId },
    select: { sourceLanguage: true, targetLanguage: true },
  });

  const chunkDir = await context.workspace.dir('chunks');
  const chunks = await chunkAudio(context.state.audioPath, chunkDir, {
    signal: context.signal,
  });

  context.logger.info('transcribing', {
    chunks: chunks.length,
    sourceLanguage: project.sourceLanguage ?? 'auto',
  });

  const collected: TranscriptSegment[] = [];
  let detectedLanguage = project.sourceLanguage;

  for (const [index, chunk] of chunks.entries()) {
    const result = await context.providers.transcription.transcribeWithSpeakers({
      audioPath: chunk.path,
      language: project.sourceLanguage,
      offsetMs: chunk.startMs,
      signal: context.signal,
    });

    // The first chunk decides the language; later chunks inherit it so a noisy
    // tail cannot flip a whole video to the wrong language mid-way.
    detectedLanguage ??= result.language;

    collected.push(...result.segments);

    await recordUsage(context.prisma, {
      userId: context.userId,
      projectId: context.projectId,
      sample: result.usage,
    });
    context.metrics.timing('provider.transcription', result.usage.latencyMs, {
      provider: result.usage.provider,
      model: result.usage.model,
    });

    await context.reportProgress('TRANSCRIBING', (index + 1) / chunks.length);
  }

  if (collected.length === 0) {
    throw new AppError('TRANSCRIPTION_FAILED', 'No speech detected in the audio');
  }

  // Re-id after concatenation so ids are unique and ordered across chunks.
  const normalized = normalizeSegments(collected).map((segment, index) => ({
    ...segment,
    id: `seg-${String(index).padStart(4, '0')}`,
  }));

  // Merging adjacent same-speaker lines produces far more natural TTS than
  // synthesising a stream of two-word fragments, and cuts provider calls.
  const merged = mergeAdjacentSegments(normalized).map((segment, index) => ({
    ...segment,
    id: `seg-${String(index).padStart(4, '0')}`,
  }));

  await persistTranscript(context, merged, detectedLanguage ?? 'en');

  context.logger.info('transcript stored', {
    rawSegments: collected.length,
    mergedSegments: merged.length,
    speakers: new Set(merged.map((s) => s.speakerId)).size,
    detectedLanguage,
  });
}

/**
 * DIARIZING — assign a consistent voice to every detected speaker.
 *
 * The speaker split itself came from the transcription model above; this stage
 * turns those labels into persisted `Speaker` rows with a voice each, honouring
 * any voice the user already picked in the wizard.
 */
export async function diarizeStage(context: JobContext): Promise<void> {
  const segments = await context.prisma.transcriptSegment.findMany({
    where: { projectId: context.projectId },
    select: { speakerKey: true, startMs: true, endMs: true },
  });

  if (segments.length === 0) {
    throw new AppError('DIARIZATION_FAILED', 'No segments to attribute to speakers');
  }

  const speakerKeys = [...new Set(segments.map((s) => s.speakerKey))].sort();

  // Voices the user chose in the wizard win over auto-assignment.
  const existing = await context.prisma.speaker.findMany({
    where: { projectId: context.projectId },
    select: { speakerKey: true, voiceId: true },
  });
  const preselected = new Map(existing.map((s) => [s.speakerKey, s.voiceId]));

  const unassigned = speakerKeys.filter((key) => !preselected.has(key));
  const autoAssigned = assignVoices(unassigned);

  const voiceAssignment: Record<string, string> = {};
  for (const key of speakerKeys) {
    voiceAssignment[key] = preselected.get(key) ?? autoAssigned[key] ?? 'openai:marin';
  }

  const profiles = buildSpeakerProfiles(
    segments.map((s) => ({ speakerId: s.speakerKey, startMs: s.startMs, endMs: s.endMs })),
    voiceAssignment,
  );

  for (const profile of profiles) {
    const speaker = await context.prisma.speaker.upsert({
      where: { projectId_speakerKey: { projectId: context.projectId, speakerKey: profile.id } },
      create: {
        projectId: context.projectId,
        speakerKey: profile.id,
        label: profile.label,
        voiceId: profile.voiceId,
        colorIndex: profile.colorIndex,
        totalSpeakingMs: profile.totalSpeakingMs,
        segmentCount: profile.segmentCount,
      },
      update: {
        colorIndex: profile.colorIndex,
        totalSpeakingMs: profile.totalSpeakingMs,
        segmentCount: profile.segmentCount,
        // voiceId deliberately not overwritten — the user's choice is sticky.
      },
    });

    await context.prisma.transcriptSegment.updateMany({
      where: { projectId: context.projectId, speakerKey: profile.id },
      data: { speakerId: speaker.id },
    });
  }

  context.logger.info('speakers assigned', {
    speakers: profiles.map((p) => ({ id: p.id, voiceId: p.voiceId })),
  });
}

async function persistTranscript(
  context: JobContext,
  segments: TranscriptSegment[],
  detectedLanguage: string,
): Promise<void> {
  await context.prisma.$transaction(async (tx) => {
    await tx.transcriptSegment.deleteMany({ where: { projectId: context.projectId } });

    await tx.transcriptSegment.createMany({
      data: segments.map((segment, index) => ({
        projectId: context.projectId,
        index,
        speakerKey: segment.speakerId,
        startMs: segment.startMs,
        endMs: segment.endMs,
        sourceText: segment.sourceText,
        confidence: segment.confidence ?? null,
      })),
    });

    await tx.project.update({
      where: { id: context.projectId },
      data: { detectedLanguage },
    });
  });

  context.state.detectedLanguage = detectedLanguage;
}
