import type { FastifyInstance } from 'fastify';
import { checkDatabase, type PrismaClient } from '@filmo/database';
import { checkFfmpegAvailable } from '@filmo/media';
import {
  LANGUAGE_CAPABILITIES,
  OPENAI_VOICE_PRESETS,
  FUTURE_FEATURES,
  MVP_LIMITATIONS,
  AI_VOICE_DISCLOSURE,
} from '@filmo/shared';
import { getModelRegistry, getRealtimeCapability, type Env } from '@filmo/config';
import { checkRedis, queueStats } from '../lib/queue.js';
import { requireInternal } from '../plugins/auth.js';

/**
 * Health, readiness and public metadata.
 *
 * `/health`  — is the process alive? Never touches a dependency, so a Redis
 *              blip cannot make the platform restart a healthy container.
 * `/ready`   — can it actually serve traffic? Checks DB, Redis and FFmpeg.
 */
export function registerHealthRoutes(app: FastifyInstance, prisma: PrismaClient, env: Env): void {
  const startedAt = Date.now();

  app.get('/health', { schema: { tags: ['ops'], summary: 'Liveness probe' } }, async () => ({
    status: 'ok',
    service: 'api',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  }));

  app.get('/ready', { schema: { tags: ['ops'], summary: 'Readiness probe' } }, async (_request, reply) => {
    const [database, redis, ffmpeg] = await Promise.all([
      checkDatabase(prisma),
      checkRedis(env),
      checkFfmpegAvailable(),
    ]);

    const ready = database && redis;
    return reply.status(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'degraded',
      checks: {
        database,
        redis,
        ffmpeg: ffmpeg.ffmpeg,
        ffprobe: ffmpeg.ffprobe,
        storage: env.STORAGE_DRIVER,
        providerMode: env.PROVIDER_MODE,
      },
    });
  });

  /** Queue depth — internal only; it reveals platform load. */
  app.get(
    '/v1/ops/queue',
    { schema: { tags: ['ops'], summary: 'Queue depth (internal)' } },
    async (request) => {
      requireInternal(request);
      return { queue: await queueStats(env) };
    },
  );

  /**
   * Public capability document.
   *
   * The marketing site, the wizard and the Telegram bot all read their language
   * lists from here, so there is exactly one source of truth about what is
   * supported, what is experimental and what the MVP cannot do.
   */
  app.get(
    '/v1/meta',
    { schema: { tags: ['meta'], summary: 'Languages, voices, limits and honest capability notes' } },
    async () => ({
      languages: LANGUAGE_CAPABILITIES,
      voices: OPENAI_VOICE_PRESETS,
      limits: {
        maxVideoDurationSeconds: env.MAX_VIDEO_DURATION_SECONDS,
        maxUploadBytes: env.MAX_UPLOAD_BYTES,
        mediaRetentionHours: env.MEDIA_RETENTION_HOURS,
        signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
      },
      limitations: MVP_LIMITATIONS,
      futureFeatures: FUTURE_FEATURES,
      disclosure: AI_VOICE_DISCLOSURE,
      // `demoMode: true` means results come from offline adapters. The UI shows
      // this prominently so a fake result is never mistaken for a real one.
      demoMode: env.PROVIDER_MODE === 'mock',
      realtime: getRealtimeCapability(),
      models:
        env.NODE_ENV === 'production'
          ? undefined
          : // Model ids are useful when debugging locally, but they are
            // configuration, not public API, so production omits them.
            getModelRegistry(env),
    }),
  );
}
