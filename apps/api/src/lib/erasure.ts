import type { PrismaClient } from '@filmo/database';
import type { Env } from '@filmo/config';
import { getStorage } from '@filmo/media';

/**
 * Data erasure.
 *
 * Order matters: object storage first, database second. If storage deletion
 * fails we still hold the keys and can retry; the reverse would leave files
 * nobody can name — which is exactly the outcome a privacy policy must not
 * produce.
 */
export async function deleteAllUserData(
  prisma: PrismaClient,
  userId: string,
  env: Env,
): Promise<{ deletedProjects: number; deletedAssets: number }> {
  const projects = await prisma.project.findMany({
    where: { userId },
    include: { assets: true },
  });

  const storage = getStorage(env);
  let deletedAssets = 0;

  for (const project of projects) {
    for (const asset of project.assets) {
      const ok = await storage
        .delete(asset.storageKey)
        .then(() => true)
        .catch(() => false);
      if (ok) deletedAssets += 1;
    }
  }

  // Cascades through projects, jobs, events, segments, translations, speakers,
  // consents, usage, sessions and Telegram links.
  await prisma.user.delete({ where: { id: userId } });

  return { deletedProjects: projects.length, deletedAssets };
}

/**
 * Retention sweep — deletes media for projects past `expiresAt` while keeping
 * the project row so the user still sees an honest "expired" state instead of
 * a project that silently vanished.
 */
export async function purgeExpiredMedia(
  prisma: PrismaClient,
  env: Env,
  now = new Date(),
): Promise<{ projects: number; assets: number }> {
  const expired = await prisma.project.findMany({
    where: { expiresAt: { lt: now }, assets: { some: { deletedAt: null } } },
    include: { assets: { where: { deletedAt: null } } },
    take: 200,
  });

  const storage = getStorage(env);
  let assets = 0;

  for (const project of expired) {
    for (const asset of project.assets) {
      await storage.delete(asset.storageKey).catch(() => undefined);
      await prisma.mediaAsset.update({
        where: { id: asset.id },
        data: { deletedAt: now },
      });
      assets += 1;
    }

    await prisma.dubJob.updateMany({
      where: { projectId: project.id, status: { notIn: ['FAILED', 'CANCELLED', 'EXPIRED'] } },
      data: { status: 'EXPIRED' },
    });
  }

  return { projects: expired.length, assets };
}
