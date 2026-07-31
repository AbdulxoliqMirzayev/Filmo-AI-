import { AppError, charBudgetForSlot } from '@filmo/shared';
import { MODEL_SETTINGS } from '@filmo/config';
import type { JobContext } from '../context.js';
import { recordUsage } from '../lib/job-state.js';

/**
 * TRANSLATING.
 *
 * Two things make this more than "call a translate API":
 *
 *  1. **Context.** Segments are sent in batches with a few neighbouring lines
 *     on either side as read-only context, so pronouns, jokes and callbacks
 *     survive. Those context lines are never re-translated.
 *
 *  2. **Character budget.** Each segment carries a budget derived from its time
 *     slot. Asking the model to compress *text* is far better than asking
 *     FFmpeg to compress *audio* later — the alternative is speeding speech up
 *     until it stops sounding human.
 */
export async function translateStage(context: JobContext): Promise<void> {
  const project = await context.prisma.project.findUniqueOrThrow({
    where: { id: context.projectId },
    select: { targetLanguage: true, detectedLanguage: true, sourceLanguage: true },
  });

  const segments = await context.prisma.transcriptSegment.findMany({
    where: { projectId: context.projectId },
    orderBy: { index: 'asc' },
    include: { translation: true },
  });

  if (segments.length === 0) {
    throw new AppError('TRANSLATION_FAILED', 'No segments to translate');
  }

  const sourceLanguage = project.detectedLanguage ?? project.sourceLanguage ?? 'auto';

  // Skip segments a human already edited, and segments translated into the
  // language we are targeting — this is what makes a regenerate cheap.
  const pending = segments.filter(
    (segment) =>
      !segment.translation ||
      segment.translation.targetLanguage !== project.targetLanguage ||
      (!segment.translation.edited && segment.translation.translatedText.length === 0),
  );

  if (pending.length === 0) {
    context.logger.info('translation already complete, skipping');
    return;
  }

  const batchSize = MODEL_SETTINGS.translation.batchSize;
  const contextWindow = MODEL_SETTINGS.translation.contextWindow;

  for (let offset = 0; offset < pending.length; offset += batchSize) {
    const batch = pending.slice(offset, offset + batchSize);
    const firstIndex = batch[0]?.index ?? 0;
    const lastIndex = batch[batch.length - 1]?.index ?? 0;

    const response = await context.providers.translation.translate({
      sourceLanguage,
      targetLanguage: project.targetLanguage,
      segments: batch.map((segment) => ({
        id: segment.id,
        speakerId: segment.speakerKey,
        sourceText: segment.sourceText,
        charBudget: charBudgetForSlot(segment.endMs - segment.startMs),
      })),
      contextBefore: segments
        .filter((s) => s.index >= firstIndex - contextWindow && s.index < firstIndex)
        .map((s) => `${s.speakerKey}: ${s.sourceText}`),
      contextAfter: segments
        .filter((s) => s.index > lastIndex && s.index <= lastIndex + contextWindow)
        .map((s) => `${s.speakerKey}: ${s.sourceText}`),
      signal: context.signal,
    });

    await context.prisma.$transaction(
      response.translations.map((translation) =>
        context.prisma.translation.upsert({
          where: { segmentId: translation.id },
          create: {
            segmentId: translation.id,
            targetLanguage: project.targetLanguage,
            translatedText: translation.translatedText,
            model: response.usage.model,
          },
          update: {
            targetLanguage: project.targetLanguage,
            translatedText: translation.translatedText,
            model: response.usage.model,
            edited: false,
          },
        }),
      ),
    );

    await recordUsage(context.prisma, {
      userId: context.userId,
      projectId: context.projectId,
      sample: response.usage,
    });
    context.metrics.timing('provider.translation', response.usage.latencyMs, {
      model: response.usage.model,
    });

    await context.reportProgress(
      'TRANSLATING',
      Math.min(1, (offset + batch.length) / pending.length),
    );
  }

  context.state.targetLanguage = project.targetLanguage;
  context.logger.info('translation complete', {
    translated: pending.length,
    total: segments.length,
    targetLanguage: project.targetLanguage,
  });
}
