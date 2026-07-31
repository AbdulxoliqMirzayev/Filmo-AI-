import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';
export * from './mappers.js';

/**
 * One Prisma client per process.
 *
 * Next.js dev-mode hot reload would otherwise open a new pool on every edit and
 * exhaust Postgres connections, so we stash the instance on `globalThis`
 * outside production.
 */
const globalForPrisma = globalThis as unknown as { __filmoPrisma?: PrismaClient };

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient({
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
    log:
      process.env.NODE_ENV === 'development'
        ? [{ level: 'warn', emit: 'stdout' }, { level: 'error', emit: 'stdout' }]
        : [{ level: 'error', emit: 'stdout' }],
  });
}

export const prisma: PrismaClient = globalForPrisma.__filmoPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__filmoPrisma = prisma;
}

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}

/**
 * Readiness probe — a real round-trip, not just "the object exists".
 *
 * Bounded by a timeout: when Postgres is unreachable, Prisma's connect can hang
 * for a long time, and a readiness endpoint that blocks is worse than one that
 * reports "not ready" — orchestrators interpret a hang as a healthy-but-slow
 * container and never restart it.
 */
export async function checkDatabase(
  client: PrismaClient = prisma,
  timeoutMs = 3_000,
): Promise<boolean> {
  try {
    await Promise.race([
      client.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
    ]);
    return true;
  } catch {
    return false;
  }
}
