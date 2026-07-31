import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { AppError } from '@filmo/shared';
import { prisma as defaultPrisma, type PrismaClient } from '@filmo/database';
import { createLogger, loadEnv, type Env, type Logger } from '@filmo/config';
import { registerErrorHandling } from './plugins/errors.js';
import { registerAuth } from './plugins/auth.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerUploadRoutes } from './routes/uploads.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerTelegramRoutes } from './routes/telegram.js';
import { registerInternalRoutes } from './routes/internal.js';
import { registerLocalStorageRoutes } from './routes/local-storage.js';
import { ERROR_RESPONSE_SCHEMA, OPENAPI_INFO } from './lib/openapi.js';

export type BuildServerOptions = {
  env?: Env;
  prisma?: PrismaClient;
  logger?: Logger;
};

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const env = options.env ?? loadEnv();
  const prisma = options.prisma ?? defaultPrisma;
  const logger = options.logger ?? createLogger({ name: 'api' });

  const app = Fastify({
    // Fastify's own logger is disabled — we emit our own structured JSON with
    // request ids so API, worker and bot logs share one format.
    logger: false,
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
    // We mint our own request id in the error plugin; Fastify's would collide
    // with the `x-request-id` a caller may already have set.
    requestIdHeader: false,
  });

  registerErrorHandling(app, logger);

  await app.register(cookie, { secret: env.AUTH_SECRET });

  await app.register(cors, {
    /**
     * Strict allowlist. Requests with no Origin (server-to-server, curl,
     * Telegram) are allowed through here and are separately authenticated by
     * the internal-token check — CORS is a browser control, not an auth
     * mechanism, and pretending otherwise leads to bad decisions.
     */
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      const allowed = env.CORS_ALLOWED_ORIGINS.length > 0
        ? env.CORS_ALLOWED_ORIGINS
        : [env.APP_URL];
      callback(null, allowed.includes(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'x-request-id',
      'x-internal-token',
      'x-acting-user',
    ],
    exposedHeaders: ['x-request-id'],
    maxAge: 86_400,
  });

  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    // Authenticated users get their own bucket; anonymous callers share by IP.
    keyGenerator: (request) => request.user?.id ?? request.ip,
    // Internal services and health probes must never be throttled.
    allowList: (request) => request.isInternal || request.url === '/health',
    addHeadersOnExceeding: { 'x-ratelimit-remaining': true },
    errorResponseBuilder: () => {
      throw new AppError('RATE_LIMITED', 'Too many requests');
    },
  });

  await app.register(swagger, {
    openapi: {
      info: OPENAPI_INFO,
      servers: [{ url: env.API_URL }],
      components: {
        securitySchemes: {
          sessionCookie: { type: 'apiKey', in: 'cookie', name: 'filmo_session' },
          bearerAuth: { type: 'http', scheme: 'bearer' },
        },
        schemas: { Error: ERROR_RESPONSE_SCHEMA },
      },
      tags: [
        { name: 'auth', description: 'Accounts and sessions' },
        { name: 'uploads', description: 'Presigned uploads' },
        { name: 'projects', description: 'Dubbing projects' },
        { name: 'jobs', description: 'Job progress' },
        { name: 'telegram', description: 'Telegram webhook' },
        { name: 'meta', description: 'Capabilities and limits' },
        { name: 'ops', description: 'Health and readiness' },
      ],
    },
  });

  if (env.NODE_ENV !== 'production') {
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }

  registerAuth(app, prisma, env);

  registerHealthRoutes(app, prisma, env);
  registerAuthRoutes(app, prisma, env);
  registerUploadRoutes(app, env);
  registerProjectRoutes(app, prisma, env, logger);
  registerJobRoutes(app, prisma, env);
  registerTelegramRoutes(app, env, logger);
  registerInternalRoutes(app, prisma, env, logger);
  registerLocalStorageRoutes(app, env, logger);

  /** Machine-readable spec — consumed by CI and by client generators. */
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
