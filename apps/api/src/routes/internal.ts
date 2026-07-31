import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError, consentSchema, createProjectRequestSchema } from '@filmo/shared';
import type { PrismaClient } from '@filmo/database';
import type { Env, Logger } from '@filmo/config';
import { requireInternal } from '../plugins/auth.js';
import { createProject } from '../lib/projects.js';
import { enqueueDubJob } from '../lib/queue.js';

/**
 * Service-to-service endpoints for the Telegram bot.
 *
 * The bot never touches the database directly for project creation — it calls
 * these, so the exact same validation, consent recording and queueing rules
 * apply to a Telegram user as to a web user. That is the mechanism behind
 * "bot and web share one pipeline", rather than just an aspiration.
 */

const linkTelegramSchema = z.object({
  telegramId: z.string().min(1).max(64),
  username: z.string().max(64).optional(),
  firstName: z.string().max(128).optional(),
  locale: z.enum(['uz', 'ru', 'en']).default('uz'),
});

const telegramProjectSchema = createProjectRequestSchema.extend({
  telegramId: z.string().min(1).max(64),
  consent: consentSchema,
});

export function registerInternalRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  env: Env,
  logger: Logger,
): void {
  /**
   * Find or create the shadow user behind a Telegram account.
   *
   * The account is created with `isAnonymous: true` and no password: it cannot
   * be signed into from the web. The schema already supports linking it to a
   * real account later (Account/provider mapping) without a migration.
   */
  app.post(
    '/v1/internal/telegram/users',
    { schema: { hide: true } },
    async (request) => {
      requireInternal(request);
      const body = linkTelegramSchema.parse(request.body);

      const existing = await prisma.telegramUser.findUnique({
        where: { telegramId: body.telegramId },
        include: { user: true },
      });

      if (existing?.user) {
        const updated = await prisma.telegramUser.update({
          where: { id: existing.id },
          data: {
            locale: body.locale,
            ...(body.username ? { username: body.username } : {}),
            ...(body.firstName ? { firstName: body.firstName } : {}),
          },
        });
        return { userId: existing.user.id, telegramUserId: updated.id, locale: updated.locale };
      }

      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            // Synthetic, non-routable address: it is a primary key, not a mailbox.
            email: `telegram-${body.telegramId}@telegram.local`,
            name: body.firstName ?? null,
            locale: body.locale,
            isAnonymous: true,
          },
        });

        const telegramUser = await tx.telegramUser.upsert({
          where: { telegramId: body.telegramId },
          create: {
            telegramId: body.telegramId,
            userId: user.id,
            locale: body.locale,
            ...(body.username ? { username: body.username } : {}),
            ...(body.firstName ? { firstName: body.firstName } : {}),
          },
          update: { userId: user.id, locale: body.locale },
        });

        return { userId: user.id, telegramUserId: telegramUser.id };
      });

      logger.info('telegram user provisioned', { telegramUserId: created.telegramUserId });
      return { ...created, locale: body.locale };
    },
  );

  app.post(
    '/v1/internal/telegram/projects',
    { schema: { hide: true } },
    async (request, reply) => {
      requireInternal(request);
      const body = telegramProjectSchema.parse(request.body);

      const telegramUser = await prisma.telegramUser.findUnique({
        where: { telegramId: body.telegramId },
        select: { userId: true },
      });
      if (!telegramUser?.userId) {
        throw new AppError('NOT_FOUND', 'Telegram user is not provisioned');
      }

      const result = await createProject(
        prisma,
        {
          ...body,
          source: 'telegram',
          surface: 'telegram',
          userId: telegramUser.userId,
        },
        env,
      );

      await enqueueDubJob(
        { jobId: result.jobId, projectId: result.projectId, userId: telegramUser.userId },
        env,
      );

      logger.info('telegram project queued', {
        projectId: result.projectId,
        jobId: result.jobId,
      });

      return reply.status(201).send({ ...result, userId: telegramUser.userId });
    },
  );

  /** Erase everything for a Telegram user — backs the bot's /delete command. */
  app.delete('/v1/internal/telegram/users/:telegramId', { schema: { hide: true } }, async (request) => {
    requireInternal(request);
    const { telegramId } = request.params as { telegramId: string };

    const telegramUser = await prisma.telegramUser.findUnique({
      where: { telegramId },
      select: { userId: true },
    });
    if (!telegramUser?.userId) return { deletedProjects: 0, deletedAssets: 0 };

    const { deleteAllUserData } = await import('../lib/erasure.js');
    return deleteAllUserData(prisma, telegramUser.userId, env);
  });

  /** Signed download URL for a finished dub, minted for the bot. */
  app.get('/v1/internal/projects/:id/result-url', { schema: { hide: true } }, async (request) => {
    requireInternal(request);
    const { id } = request.params as { id: string };

    const asset = await prisma.mediaAsset.findFirst({
      where: { projectId: id, kind: 'DUBBED_VIDEO', deletedAt: null },
      select: { storageKey: true, sizeBytes: true },
    });
    if (!asset) throw new AppError('NOT_FOUND', 'No dubbed result for this project');

    const { getStorage } = await import('@filmo/media');
    const url = await getStorage(env).presignDownload(
      asset.storageKey,
      env.SIGNED_URL_TTL_SECONDS,
      'filmo-dub.mp4',
    );

    return {
      url,
      sizeBytes: asset.sizeBytes ? Number(asset.sizeBytes) : null,
      expiresInSeconds: env.SIGNED_URL_TTL_SECONDS,
    };
  });
}
