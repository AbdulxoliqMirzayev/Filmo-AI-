import type { PrismaClient } from '@filmo/database';
import type { Env, Logger } from '@filmo/config';
import { getStorage } from '@filmo/media';

/**
 * Retention sweeper.
 *
 * Runs inside the worker rather than as a separate cron service — it is a small
 * amount of work and this keeps the deploy surface to three services. It
 * deletes media past `expiresAt` and marks the job EXPIRED, so the user sees an
 * honest "this project has expired" state instead of a project whose files
 * silently vanished.
 *
 * Project rows themselves are kept; only bytes are deleted. Users delete their
 * own projects explicitly.
 */
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const BATCH_SIZE = 100;

export type SweeperOptions = {
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  intervalMs?: number;
};

export function startRetentionSweeper(options: SweeperOptions): () => void {
  const interval = options.intervalMs ?? SWEEP_INTERVAL_MS;

  const timer = setInterval(() => {
    void sweepOnce(options).catch((error: unknown) => {
      options.logger.error('retention sweep failed', { err: error });
    });
  }, interval);

  // Do not hold the event loop open just for the sweeper.
  timer.unref?.();

  // First pass shortly after boot, so a restarted worker cleans up promptly.
  const initial = setTimeout(() => {
    void sweepOnce(options).catch(() => undefined);
  }, 30_000);
  initial.unref?.();

  return () => {
    clearInterval(timer);
    clearTimeout(initial);
  };
}

export async function sweepOnce(
  options: Pick<SweeperOptions, 'prisma' | 'env' | 'logger'>,
  now = new Date(),
): Promise<{ projects: number; assets: number }> {
  const { prisma, env, logger } = options;

  const expired = await prisma.project.findMany({
    where: {
      expiresAt: { lt: now },
      assets: { some: { deletedAt: null } },
    },
    include: { assets: { where: { deletedAt: null } } },
    take: BATCH_SIZE,
  });

  if (expired.length === 0) return { projects: 0, assets: 0 };

  const storage = getStorage(env);
  let assets = 0;

  for (const project of expired) {
    for (const asset of project.assets) {
      await storage.delete(asset.storageKey).catch((error: unknown) => {
        logger.warn('could not delete expired object', { storageKey: asset.storageKey, err: error });
      });
      await prisma.mediaAsset.update({ where: { id: asset.id }, data: { deletedAt: now } });
      assets += 1;
    }

    await prisma.dubJob.updateMany({
      where: {
        projectId: project.id,
        status: { notIn: ['FAILED', 'CANCELLED', 'EXPIRED'] },
      },
      data: { status: 'EXPIRED' },
    });
  }

  logger.info('retention sweep', { projects: expired.length, assets });
  return { projects: expired.length, assets };
}
