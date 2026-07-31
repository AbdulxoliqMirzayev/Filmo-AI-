import { Redis } from 'ioredis';
import type { Update } from 'grammy/types';
import { createLogger, loadEnv } from '@filmo/config';
import { disconnectPrisma, prisma } from '@filmo/database';
import { createBot } from './bot.js';

const TELEGRAM_UPDATE_CHANNEL = 'filmo:telegram:updates';

/**
 * Telegram bot entrypoint.
 *
 * Two run modes:
 *
 *  - `polling`  — local development. The bot talks to Telegram directly; no
 *                 public URL needed.
 *  - `webhook`  — production. The API receives the webhook (it already has TLS
 *                 and a public hostname) and pushes raw updates onto a Redis
 *                 list. This process drains that list.
 *
 * The indirection means the bot can restart without Telegram seeing a single
 * failed delivery: updates queue in Redis instead of being dropped.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ name: 'telegram-bot' });

  if (!env.TELEGRAM_BOT_TOKEN) {
    logger.warn('TELEGRAM_BOT_TOKEN is not set — bot will not start');
    // Exit 0: a deployment without a bot token is a valid configuration, not a
    // crash loop.
    return;
  }

  const bot = createBot({ prisma, env, logger });
  await bot.init();

  logger.info('bot initialised', {
    username: bot.botInfo.username,
    mode: env.TELEGRAM_MODE,
  });

  let redis: Redis | null = null;
  let draining = false;

  if (env.TELEGRAM_MODE === 'webhook') {
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    draining = true;

    void (async () => {
      while (draining) {
        try {
          // Blocking pop: no polling loop, no wasted CPU while idle.
          const entry = await redis.brpop(TELEGRAM_UPDATE_CHANNEL, 5);
          if (!entry) continue;

          const [, raw] = entry;
          const update = JSON.parse(raw) as Update;
          await bot.handleUpdate(update);
        } catch (error) {
          if (!draining) break;
          logger.error('failed to handle queued update', { err: error });
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
      }
    })();

    logger.info('draining webhook updates from redis', { channel: TELEGRAM_UPDATE_CHANNEL });
  } else {
    // `drop_pending_updates` avoids replaying a backlog accumulated while the
    // dev machine was off.
    void bot.start({
      drop_pending_updates: true,
      onStart: () => logger.info('long polling started'),
    });
  }

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('shutting down', { signal });
    draining = false;
    await bot.stop().catch(() => undefined);
    await redis?.quit().catch(() => undefined);
    await disconnectPrisma().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled rejection', { err: reason instanceof Error ? reason : String(reason) });
  });
}

main().catch((error: unknown) => {
  console.error('Failed to start Telegram bot:', error);
  process.exit(1);
});
