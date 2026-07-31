import type { FastifyInstance } from 'fastify';
import {
  AppError,
  createProjectRequestSchema,
  listProjectsQuerySchema,
  regenerateRequestSchema,
  startProjectRequestSchema,
  updateSpeakerRequestSchema,
  updateTranscriptRequestSchema,
  assertOwnership,
  isKnownVoiceId,
} from '@filmo/shared';
import type { PrismaClient } from '@filmo/database';
import type { Env, Logger } from '@filmo/config';
import { requireAuth } from '../plugins/auth.js';
import { jsonSchema } from '../lib/openapi.js';
import {
  cancelJob,
  createProject,
  deleteProject,
  getLatestJob,
  getProjectDetail,
  listProjects,
  retryJob,
  updateSpeakerVoice,
  updateTranslations,
} from '../lib/projects.js';
import { enqueueDubJob, removeDubJob, requestCancel } from '../lib/queue.js';

export function registerProjectRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  env: Env,
  logger: Logger,
): void {
  app.post(
    '/v1/projects',
    {
      schema: {
        tags: ['projects'],
        summary: 'Create a dubbing project from an uploaded object',
        body: jsonSchema(createProjectRequestSchema),
      },
      config: { rateLimit: { max: 30, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      const body = createProjectRequestSchema.parse(request.body);

      // Idempotency-Key makes a retried POST return the SAME project instead of
      // creating a duplicate — important on flaky mobile connections.
      const idempotencyKey = headerString(request.headers['idempotency-key']);

      const result = await createProject(
        prisma,
        {
          ...body,
          userId: user.id,
          surface: body.source,
          ipHash: app.ipHash(request.ip),
          userAgent: request.headers['user-agent'],
          idempotencyKey: idempotencyKey ? `${user.id}:${idempotencyKey}` : undefined,
        },
        env,
      );

      logger.info('project created', {
        requestId: request.requestId,
        projectId: result.projectId,
        jobId: result.jobId,
        targetLanguage: body.targetLanguage,
      });

      return reply.status(201).send(result);
    },
  );

  app.get(
    '/v1/projects',
    {
      schema: {
        tags: ['projects'],
        summary: 'List the caller\'s projects',
        querystring: jsonSchema(listProjectsQuerySchema),
      },
    },
    async (request) => {
      const user = requireAuth(request);
      const query = listProjectsQuerySchema.parse(request.query);
      return listProjects(prisma, user.id, query);
    },
  );

  app.get(
    '/v1/projects/:id',
    { schema: { tags: ['projects'], summary: 'Project detail with transcript and result URLs' } },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      return getProjectDetail(prisma, id, user.id, env);
    },
  );

  app.delete(
    '/v1/projects/:id',
    { schema: { tags: ['projects'], summary: 'Delete a project and every associated file' } },
    async (request, reply) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };

      const job = await getLatestJob(prisma, id);
      if (job) {
        await requestCancel(job.id, env).catch(() => undefined);
        await removeDubJob(job.id, env).catch(() => undefined);
      }

      await deleteProject(prisma, id, user.id, env);
      logger.info('project deleted', { requestId: request.requestId, projectId: id });
      return reply.status(204).send();
    },
  );

  app.post(
    '/v1/projects/:id/start',
    {
      schema: {
        tags: ['projects'],
        summary: 'Queue the dubbing pipeline',
        body: jsonSchema(startProjectRequestSchema),
      },
      config: { rateLimit: { max: 60, timeWindow: '10 minutes' } },
    },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      const body = startProjectRequestSchema.parse(request.body ?? {});

      const project = await prisma.project.findFirst({
        where: { id, deletedAt: null },
        select: { userId: true, expiresAt: true },
      });
      assertOwnership(project, user.id);

      const job = await getLatestJob(prisma, id);
      if (!job) throw new AppError('NOT_FOUND', 'No job for this project');

      if (body.speakerVoices) {
        await applyVoicePreferences(prisma, id, body.speakerVoices);
      }

      await prisma.dubJob.update({
        where: { id: job.id },
        data: { queuedAt: new Date(), cancelRequested: false },
      });

      await enqueueDubJob({ jobId: job.id, projectId: id, userId: user.id }, env);
      logger.info('job queued', { requestId: request.requestId, jobId: job.id, projectId: id });

      return { jobId: job.id, status: 'queued' };
    },
  );

  app.post(
    '/v1/projects/:id/cancel',
    { schema: { tags: ['projects'], summary: 'Request cancellation of a running job' } },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };

      const { jobId } = await cancelJob(prisma, id, user.id);
      // Flag first, then drop the queue entry: if the worker already picked the
      // job up, it will see the flag between stages and stop cleanly.
      await requestCancel(jobId, env);
      await removeDubJob(jobId, env);

      logger.info('job cancel requested', { requestId: request.requestId, jobId });
      return { jobId, status: 'cancelling' };
    },
  );

  app.post(
    '/v1/projects/:id/retry',
    {
      schema: { tags: ['projects'], summary: 'Retry a failed or cancelled job' },
      config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
    },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };

      const { jobId } = await retryJob(prisma, id, user.id, env);
      await enqueueDubJob({ jobId, projectId: id, userId: user.id }, env);

      logger.info('job retried', { requestId: request.requestId, jobId, projectId: id });
      return { jobId, status: 'queued' };
    },
  );

  app.post(
    '/v1/projects/:id/regenerate',
    {
      schema: {
        tags: ['projects'],
        summary: 'Regenerate voices, or re-dub into another language',
        body: jsonSchema(regenerateRequestSchema),
      },
      config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
    },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      const body = regenerateRequestSchema.parse(request.body ?? {});

      const project = await prisma.project.findFirst({
        where: { id, deletedAt: null },
        select: { userId: true, expiresAt: true, targetLanguage: true },
      });
      assertOwnership(project, user.id);
      if (!project) throw new AppError('NOT_FOUND', 'Project not found');

      if (project.expiresAt && project.expiresAt.getTime() < Date.now()) {
        throw new AppError('JOB_EXPIRED', 'Project media has expired');
      }

      if (body.speakerVoices) {
        await applyVoicePreferences(prisma, id, body.speakerVoices);
      }

      // Changing the target language invalidates the existing translation, so
      // we must restart from TRANSLATING regardless of what the client asked.
      const languageChanged =
        body.targetLanguage !== undefined && body.targetLanguage !== project.targetLanguage;

      if (languageChanged && body.targetLanguage) {
        await prisma.project.update({
          where: { id },
          data: { targetLanguage: body.targetLanguage },
        });
      }

      const resumeFrom = languageChanged ? 'TRANSLATING' : body.fromStage;

      const job = await prisma.dubJob.create({
        data: {
          projectId: id,
          status: 'UPLOADED',
          progress: 0,
          providerMode: env.PROVIDER_MODE,
        },
      });

      await enqueueDubJob({ jobId: job.id, projectId: id, userId: user.id, resumeFrom }, env);
      logger.info('job regenerate', {
        requestId: request.requestId,
        jobId: job.id,
        projectId: id,
        resumeFrom,
      });

      return { jobId: job.id, status: 'queued', resumeFrom };
    },
  );

  app.get(
    '/v1/projects/:id/transcript',
    { schema: { tags: ['projects'], summary: 'Transcript segments with translations' } },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      const detail = await getProjectDetail(prisma, id, user.id, env);
      return {
        segments: detail.segments,
        speakers: detail.speakers,
        sourceLanguage: detail.detectedLanguage ?? detail.sourceLanguage,
        targetLanguage: detail.targetLanguage,
      };
    },
  );

  app.patch(
    '/v1/projects/:id/transcript',
    {
      schema: {
        tags: ['projects'],
        summary: 'Edit translated segment text',
        body: jsonSchema(updateTranscriptRequestSchema),
      },
    },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      const body = updateTranscriptRequestSchema.parse(request.body);
      const updated = await updateTranslations(prisma, id, user.id, body.segments);
      return { updated };
    },
  );

  app.patch(
    '/v1/projects/:id/speakers/:speakerId',
    {
      schema: {
        tags: ['projects'],
        summary: 'Change a speaker\'s voice or label',
        body: jsonSchema(updateSpeakerRequestSchema),
      },
    },
    async (request) => {
      const user = requireAuth(request);
      const { id, speakerId } = request.params as { id: string; speakerId: string };
      const body = updateSpeakerRequestSchema.parse(request.body);

      if (body.voiceId && !isKnownVoiceId(body.voiceId)) {
        throw new AppError('VALIDATION_ERROR', 'Unknown voice id', {
          details: { voiceId: body.voiceId },
        });
      }

      await updateSpeakerVoice(prisma, id, speakerId, user.id, body);
      return { ok: true };
    },
  );
}

/**
 * Persist wizard voice choices before the pipeline runs.
 *
 * Speakers may not exist yet (diarization has not happened on a first run), so
 * we upsert placeholder rows — the worker fills in the statistics later and
 * keeps whatever voice the user picked.
 */
async function applyVoicePreferences(
  prisma: PrismaClient,
  projectId: string,
  speakerVoices: Record<string, string>,
): Promise<void> {
  for (const [speakerKey, voiceId] of Object.entries(speakerVoices)) {
    if (!isKnownVoiceId(voiceId)) {
      throw new AppError('VALIDATION_ERROR', 'Unknown voice id', { details: { voiceId } });
    }
    await prisma.speaker.upsert({
      where: { projectId_speakerKey: { projectId, speakerKey } },
      create: { projectId, speakerKey, label: speakerKey, voiceId },
      update: { voiceId },
    });
  }
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 128 ? trimmed : undefined;
}
