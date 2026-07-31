import type { PrismaClient } from '@filmo/database';
import {
  bigIntToNumber,
  toCapabilityStatus,
  toDbCapabilityStatus,
  toDbProjectSource,
  toJobStatus,
  toProjectSource,
  toSpeakerProfile,
  toStage,
  toTranscriptSegment,
} from '@filmo/database';
import {
  AppError,
  DEFAULT_MAX_ATTEMPTS,
  assertConsent,
  assertLanguagePair,
  assertOwnership,
  calculateProgress,
  checkLanguagePair,
  isPipelineStage,
  isTerminalStatus,
  type CreateProjectRequest,
  type JobView,
  type ProjectDetail,
  type ProjectSummary,
  type ErrorCode,
} from '@filmo/shared';
import type { Env } from '@filmo/config';
import { getStorage } from '@filmo/media';

/**
 * Project + job service.
 *
 * This is the single place that creates projects and moves jobs between states.
 * The REST API, the Telegram bot and the worker all go through it, which is why
 * the bot and the website behave identically — there is only one implementation
 * of the rules.
 */

export type CreateProjectInput = CreateProjectRequest & {
  userId: string;
  surface: 'web' | 'telegram' | 'api';
  ipHash?: string | undefined;
  userAgent?: string | undefined;
  idempotencyKey?: string | undefined;
};

export async function createProject(
  prisma: PrismaClient,
  input: CreateProjectInput,
  env: Env,
): Promise<{ projectId: string; jobId: string }> {
  assertConsent(input.consent);
  assertLanguagePair(input.sourceLanguage, input.targetLanguage);

  // Duration is re-verified with ffprobe in the worker; this is the early,
  // cheap rejection so we don't queue work we know will fail.
  if (
    input.clientDurationMs !== undefined &&
    input.clientDurationMs > env.MAX_VIDEO_DURATION_SECONDS * 1000
  ) {
    throw new AppError('VIDEO_TOO_LONG', 'Video exceeds the maximum duration', {
      details: { maxDurationSeconds: env.MAX_VIDEO_DURATION_SECONDS },
    });
  }
  if (input.sizeBytes > env.MAX_UPLOAD_BYTES) {
    throw new AppError('FILE_TOO_LARGE', 'File exceeds the maximum size', {
      details: { maxBytes: env.MAX_UPLOAD_BYTES },
    });
  }

  if (input.idempotencyKey) {
    const existing = await prisma.dubJob.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, projectId: true, project: { select: { userId: true } } },
    });
    if (existing) {
      assertOwnership(existing.project, input.userId);
      return { projectId: existing.projectId, jobId: existing.id };
    }
  }

  const capability = checkLanguagePair(input.sourceLanguage, input.targetLanguage);
  const capabilityStatus = capability.ok ? capability.status : 'disabled';
  const warnings = capability.ok ? capability.warnings : [];

  const expiresAt = new Date(Date.now() + env.MEDIA_RETENTION_HOURS * 3_600_000);

  const created = await prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        userId: input.userId,
        title: input.title ?? deriveTitle(input.originalFilename),
        source: toDbProjectSource(input.source),
        sourceLanguage: input.sourceLanguage,
        targetLanguage: input.targetLanguage,
        capabilityStatus: toDbCapabilityStatus(capabilityStatus),
        capabilityWarnings: warnings,
        durationMs: input.clientDurationMs ?? null,
        demoMode: env.PROVIDER_MODE === 'mock',
        expiresAt,
      },
    });

    await tx.mediaAsset.create({
      data: {
        projectId: project.id,
        kind: 'ORIGINAL_VIDEO',
        storageKey: input.storageKey,
        originalFilename: input.originalFilename,
        sizeBytes: BigInt(input.sizeBytes),
      },
    });

    const job = await tx.dubJob.create({
      data: {
        projectId: project.id,
        status: 'UPLOADED',
        progress: calculateProgress('UPLOADED'),
        maxAttempts: DEFAULT_MAX_ATTEMPTS,
        providerMode: env.PROVIDER_MODE,
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      },
    });

    await tx.jobEvent.create({
      data: {
        jobId: job.id,
        status: 'UPLOADED',
        progress: job.progress,
        messageKey: 'stages.UPLOADED',
      },
    });

    // Consent is recorded per project, per kind — this is the audit trail that
    // backs the "we never dub without permission" claim.
    await tx.consentRecord.createMany({
      data: [
        {
          userId: input.userId,
          projectId: project.id,
          kind: 'CONTENT_RIGHTS',
          granted: input.consent.contentRights,
          surface: input.surface,
          ...(input.ipHash ? { ipHash: input.ipHash } : {}),
          ...(input.userAgent ? { userAgent: input.userAgent.slice(0, 255) } : {}),
        },
        {
          userId: input.userId,
          projectId: project.id,
          kind: 'AI_DISCLOSURE',
          granted: input.consent.aiDisclosure,
          surface: input.surface,
          ...(input.ipHash ? { ipHash: input.ipHash } : {}),
          ...(input.userAgent ? { userAgent: input.userAgent.slice(0, 255) } : {}),
        },
      ],
    });

    return { projectId: project.id, jobId: job.id };
  });

  return created;
}

function deriveTitle(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return base.length > 0 ? base.slice(0, 120) : 'Untitled project';
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listProjects(
  prisma: PrismaClient,
  userId: string,
  options: { cursor?: string | undefined; limit: number; status?: string | undefined },
): Promise<{ items: ProjectSummary[]; nextCursor: string | null }> {
  const rows = await prisma.project.findMany({
    where: {
      userId,
      deletedAt: null,
      ...(options.status ? { jobs: { some: { status: options.status as never } } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: options.limit + 1,
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    include: { jobs: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });

  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;

  return {
    items: page.map((row) => toSummary(row)),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  };
}

type ProjectRowWithJob = {
  id: string;
  title: string;
  sourceLanguage: string | null;
  detectedLanguage: string | null;
  targetLanguage: string;
  durationMs: number | null;
  capabilityStatus: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date | null;
  source: string;
  jobs: { status: string; progress: number }[];
};

function toSummary(row: ProjectRowWithJob): ProjectSummary {
  const job = row.jobs[0];
  return {
    id: row.id,
    title: row.title,
    sourceLanguage: row.sourceLanguage,
    detectedLanguage: row.detectedLanguage,
    targetLanguage: row.targetLanguage,
    durationMs: row.durationMs,
    status: toJobStatus(job?.status ?? 'UPLOADED'),
    progress: job?.progress ?? 0,
    capabilityStatus: toCapabilityStatus(row.capabilityStatus),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    source: toProjectSource(row.source),
  };
}

export async function getProjectDetail(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
  env: Env,
): Promise<ProjectDetail> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    include: {
      jobs: { orderBy: { createdAt: 'desc' }, take: 1, include: { events: { orderBy: { createdAt: 'asc' } } } },
      assets: true,
      speakers: { orderBy: { speakerKey: 'asc' } },
      segments: { orderBy: { index: 'asc' }, include: { translation: true } },
    },
  });

  assertOwnership(project, userId);
  if (!project) throw new AppError('NOT_FOUND', 'Project not found');

  const original = project.assets.find((a) => a.kind === 'ORIGINAL_VIDEO' && !a.deletedAt);
  const dubbed = project.assets.find((a) => a.kind === 'DUBBED_VIDEO' && !a.deletedAt);
  const storage = getStorage(env);

  // Signed URLs are minted here, on demand, and never persisted or logged.
  const [originalUrl, dubbedUrl] = await Promise.all([
    original ? storage.presignDownload(original.storageKey, env.SIGNED_URL_TTL_SECONDS) : null,
    dubbed
      ? storage.presignDownload(
          dubbed.storageKey,
          env.SIGNED_URL_TTL_SECONDS,
          `${project.title}-${project.targetLanguage}.mp4`,
        )
      : null,
  ]);

  const job = project.jobs[0];

  return {
    ...toSummary({ ...project, jobs: project.jobs }),
    originalUrl,
    dubbedUrl,
    speakers: project.speakers.map(toSpeakerProfile),
    segments: project.segments.map(toTranscriptSegment),
    job: job ? toJobView(job) : null,
    media: {
      sizeBytes: bigIntToNumber(original?.sizeBytes),
      container: original?.container ?? null,
      width: original?.width ?? null,
      height: original?.height ?? null,
      hasAudio: original?.hasAudio ?? null,
    },
    capabilityWarnings: project.capabilityWarnings,
    demoMode: project.demoMode,
  };
}

type JobRow = {
  id: string;
  projectId: string;
  status: string;
  progress: number;
  attempt: number;
  maxAttempts: number;
  errorCode: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  updatedAt: Date;
  events?: {
    id: string;
    status: string;
    progress: number;
    messageKey: string;
    errorCode: string | null;
    durationMs: number | null;
    createdAt: Date;
  }[];
};

export function toJobView(job: JobRow): JobView {
  return {
    id: job.id,
    projectId: job.projectId,
    status: toJobStatus(job.status),
    stage: toStage(job.status),
    progress: job.progress,
    attempt: job.attempt,
    maxAttempts: job.maxAttempts,
    errorCode: (job.errorCode as ErrorCode | null) ?? null,
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    updatedAt: job.updatedAt.toISOString(),
    events: (job.events ?? []).map((event) => ({
      id: event.id,
      stage: toStage(event.status),
      status: toJobStatus(event.status),
      progress: event.progress,
      messageKey: event.messageKey,
      errorCode: (event.errorCode as ErrorCode | null) ?? null,
      createdAt: event.createdAt.toISOString(),
      durationMs: event.durationMs,
    })),
  };
}

export async function getJobForUser(
  prisma: PrismaClient,
  jobId: string,
  userId: string,
): Promise<JobView> {
  const job = await prisma.dubJob.findUnique({
    where: { id: jobId },
    include: { project: { select: { userId: true } }, events: { orderBy: { createdAt: 'asc' } } },
  });

  assertOwnership(job?.project, userId);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  return toJobView(job);
}

export async function getLatestJob(
  prisma: PrismaClient,
  projectId: string,
): Promise<{ id: string; status: string; attempt: number; maxAttempts: number } | null> {
  return prisma.dubJob.findFirst({
    where: { projectId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, attempt: true, maxAttempts: true },
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function cancelJob(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
): Promise<{ jobId: string }> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { userId: true },
  });
  assertOwnership(project, userId);

  const job = await getLatestJob(prisma, projectId);
  if (!job) throw new AppError('NOT_FOUND', 'No job for this project');
  if (isTerminalStatus(toJobStatus(job.status))) {
    throw new AppError('JOB_NOT_RETRYABLE', 'Job has already finished');
  }

  await prisma.$transaction([
    prisma.dubJob.update({
      where: { id: job.id },
      data: { cancelRequested: true },
    }),
    prisma.jobEvent.create({
      data: {
        jobId: job.id,
        status: toJobStatus(job.status) as never,
        progress: 0,
        messageKey: 'stages.CANCELLED',
      },
    }),
  ]);

  return { jobId: job.id };
}

export async function retryJob(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
  env: Env,
): Promise<{ jobId: string }> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { userId: true, expiresAt: true },
  });
  assertOwnership(project, userId);

  if (project?.expiresAt && project.expiresAt.getTime() < Date.now()) {
    throw new AppError('JOB_EXPIRED', 'Project media has expired');
  }

  const previous = await getLatestJob(prisma, projectId);
  if (!previous) throw new AppError('NOT_FOUND', 'No job for this project');

  const status = toJobStatus(previous.status);
  if (status === 'COMPLETED') {
    throw new AppError('JOB_NOT_RETRYABLE', 'Job already completed');
  }
  if (!isTerminalStatus(status)) {
    throw new AppError('JOB_NOT_RETRYABLE', 'Job is still running');
  }

  const job = await prisma.dubJob.create({
    data: {
      projectId,
      status: 'UPLOADED',
      progress: calculateProgress('UPLOADED'),
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      providerMode: env.PROVIDER_MODE,
    },
  });

  await prisma.jobEvent.create({
    data: {
      jobId: job.id,
      status: 'UPLOADED',
      progress: job.progress,
      messageKey: 'stages.UPLOADED',
    },
  });

  return { jobId: job.id };
}

/**
 * Hard delete: rows AND objects.
 *
 * Storage is emptied first — if that fails we want the row to survive so a
 * retry can still find the keys, rather than orphaning files nobody can name.
 */
export async function deleteProject(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
  env: Env,
): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: projectId },
    include: { assets: true },
  });
  assertOwnership(project, userId);
  if (!project) throw new AppError('NOT_FOUND', 'Project not found');

  const storage = getStorage(env);
  await Promise.all(
    project.assets.map((asset) => storage.delete(asset.storageKey).catch(() => undefined)),
  );

  await prisma.project.delete({ where: { id: projectId } });
}

export async function updateSpeakerVoice(
  prisma: PrismaClient,
  projectId: string,
  speakerKey: string,
  userId: string,
  update: { voiceId?: string; label?: string },
): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { userId: true },
  });
  assertOwnership(project, userId);

  const speaker = await prisma.speaker.findUnique({
    where: { projectId_speakerKey: { projectId, speakerKey } },
  });
  if (!speaker) throw new AppError('NOT_FOUND', 'Speaker not found');

  await prisma.speaker.update({
    where: { id: speaker.id },
    data: {
      ...(update.voiceId ? { voiceId: update.voiceId } : {}),
      ...(update.label ? { label: update.label } : {}),
    },
  });
}

export async function updateTranslations(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
  edits: { id: string; translatedText: string }[],
): Promise<number> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { userId: true, targetLanguage: true },
  });
  assertOwnership(project, userId);
  if (!project) throw new AppError('NOT_FOUND', 'Project not found');

  // Only segments that belong to THIS project may be edited — otherwise a
  // crafted payload could rewrite someone else's transcript.
  const owned = await prisma.transcriptSegment.findMany({
    where: { projectId, id: { in: edits.map((e) => e.id) } },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((s) => s.id));
  const applicable = edits.filter((e) => ownedIds.has(e.id));

  await prisma.$transaction(
    applicable.map((edit) =>
      prisma.translation.upsert({
        where: { segmentId: edit.id },
        create: {
          segmentId: edit.id,
          targetLanguage: project.targetLanguage,
          translatedText: edit.translatedText,
          edited: true,
        },
        update: { translatedText: edit.translatedText, edited: true },
      }),
    ),
  );

  return applicable.length;
}

export function assertNotExpired(project: { expiresAt: Date | null }): void {
  if (project.expiresAt && project.expiresAt.getTime() < Date.now()) {
    throw new AppError('JOB_EXPIRED', 'Project media has expired');
  }
}

export { isPipelineStage };
