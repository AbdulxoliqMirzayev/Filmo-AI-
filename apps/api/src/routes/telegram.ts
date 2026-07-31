import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { AppError } from '@filmo/shared';
import type { Env, Logger } from '@filmo/config';
import { getRedis } from '../lib/queue.js';

/**
 * Telegram webhook receiver.
 *
 * The API does not implement bot logic — it verifies the secret and hands the
 * raw update to the bot service over Redis. That separation means the bot can
 * be restarted or scaled independently, and a burst of updates queues instead
 * of being dropped.
 *
 * Telegram sends `X-Telegram-Bot-Api-Secret-Token`; an update without the
 * correct value is rejected before it is parsed.
 */
export const TELEGRAM_UPDATE_CHANNEL = 'filmo:telegram:updates';

export function registerTelegramRoutes(app: FastifyInstance, env: Env, logger: Logger): void {
  app.post(
    '/v1/telegram/webhook',
    {
      schema: {
        tags: ['telegram'],
        summary: 'Telegram webhook receiver',
        description:
          'Requires the `X-Telegram-Bot-Api-Secret-Token` header to match TELEGRAM_WEBHOOK_SECRET.',
      },
      // Telegram retries aggressively; the limit is generous but finite so a
      // misconfigured webhook cannot be used to hammer the service.
      config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const expected = env.TELEGRAM_WEBHOOK_SECRET;
      if (!expected) {
        throw new AppError('FORBIDDEN', 'Telegram webhook is not configured');
      }

      const provided = request.headers['x-telegram-bot-api-secret-token'];
      if (!constantTimeEquals(typeof provided === 'string' ? provided : '', expected)) {
        logger.warn('telegram webhook rejected', { requestId: request.requestId });
        // 403 with no detail — never confirm what a valid secret looks like.
        throw new AppError('FORBIDDEN', 'Invalid webhook secret');
      }

      try {
        await getRedis(env).lpush(TELEGRAM_UPDATE_CHANNEL, JSON.stringify(request.body));
        // Cap the backlog so a stuck bot cannot fill Redis.
        await getRedis(env).ltrim(TELEGRAM_UPDATE_CHANNEL, 0, 9_999);
      } catch (error) {
        logger.error('telegram update enqueue failed', { requestId: request.requestId, err: error });
        // Returning 200 anyway: Telegram would otherwise retry the same update
        // forever, and we have already logged the failure.
      }

      return reply.status(200).send({ ok: true });
    },
  );
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
}
