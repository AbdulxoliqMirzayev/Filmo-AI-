import { createLogger, loadEnv } from '@filmo/config';
import { disconnectPrisma } from '@filmo/database';
import { buildServer } from './server.js';
import { closeQueue } from './lib/queue.js';

/**
 * API entrypoint.
 *
 * Binds 0.0.0.0 because Railway (and every container platform) routes to the
 * container's external interface, not localhost.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ name: 'api' });

  const app = await buildServer({ env, logger });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('shutting down', { signal });
    // Stop accepting connections, let in-flight requests finish, then release
    // the pools. Killing Prisma first would fail requests that are mid-query.
    await app.close().catch(() => undefined);
    await closeQueue().catch(() => undefined);
    await disconnectPrisma().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled rejection', { err: reason instanceof Error ? reason : String(reason) });
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });

  logger.info('api listening', {
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    providerMode: env.PROVIDER_MODE,
    storageDriver: env.STORAGE_DRIVER,
  });
}

main().catch((error: unknown) => {
  // Config errors happen before the logger exists, so this one goes to stderr.
  console.error('Failed to start API:', error);
  process.exit(1);
});
