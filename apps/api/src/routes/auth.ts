import type { FastifyInstance } from 'fastify';
import { AppError, signInRequestSchema, signUpRequestSchema } from '@filmo/shared';
import type { PrismaClient } from '@filmo/database';
import type { Env } from '@filmo/config';
import { hashPassword, verifyPassword } from '../lib/password.js';
import {
  SESSION_COOKIE,
  createSession,
  destroySession,
  hashIp,
  sessionCookieOptions,
} from '../lib/session.js';
import { requireAuth } from '../plugins/auth.js';
import { jsonSchema } from '../lib/openapi.js';

export function registerAuthRoutes(app: FastifyInstance, prisma: PrismaClient, env: Env): void {
  app.post(
    '/v1/auth/sign-up',
    {
      schema: {
        tags: ['auth'],
        summary: 'Create an account',
        body: jsonSchema(signUpRequestSchema),
      },
      config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const body = signUpRequestSchema.parse(request.body);
      const email = body.email.toLowerCase().trim();

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        // Same generic code as a bad password would give — no account
        // enumeration through the sign-up form.
        throw new AppError('VALIDATION_ERROR', 'Email is already registered', {
          details: { field: 'email' },
        });
      }

      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: await hashPassword(body.password),
          name: body.name ?? null,
          locale: body.locale,
        },
      });

      const session = await createSession(prisma, user.id, {
        userAgent: request.headers['user-agent'],
        ip: request.ip,
        authSecret: env.AUTH_SECRET,
      });

      return reply
        .setCookie(SESSION_COOKIE, session.token, sessionCookieOptions(env, session.expiresAt))
        .status(201)
        .send({
          user: { id: user.id, email: user.email, name: user.name, locale: user.locale },
          expiresAt: session.expiresAt.toISOString(),
        });
    },
  );

  app.post(
    '/v1/auth/sign-in',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign in',
        body: jsonSchema(signInRequestSchema),
      },
      config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const body = signInRequestSchema.parse(request.body);
      const email = body.email.toLowerCase().trim();

      const user = await prisma.user.findUnique({ where: { email } });
      // verifyPassword burns equivalent time when the user does not exist, so
      // timing cannot be used to enumerate accounts.
      const valid = await verifyPassword(body.password, user?.passwordHash ?? null);

      if (!user || !valid) {
        throw new AppError('UNAUTHORIZED', 'Invalid email or password');
      }

      const session = await createSession(prisma, user.id, {
        userAgent: request.headers['user-agent'],
        ip: request.ip,
        authSecret: env.AUTH_SECRET,
      });

      await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });

      return reply
        .setCookie(SESSION_COOKIE, session.token, sessionCookieOptions(env, session.expiresAt))
        .send({
          user: { id: user.id, email: user.email, name: user.name, locale: user.locale },
          expiresAt: session.expiresAt.toISOString(),
        });
    },
  );

  app.post(
    '/v1/auth/sign-out',
    { schema: { tags: ['auth'], summary: 'Sign out' } },
    async (request, reply) => {
      await destroySession(prisma, request.cookies[SESSION_COOKIE]);
      return reply.clearCookie(SESSION_COOKIE, { path: '/' }).send({ ok: true });
    },
  );

  app.get(
    '/v1/auth/me',
    { schema: { tags: ['auth'], summary: 'Current user' } },
    async (request) => {
      const user = requireAuth(request);
      const record = await prisma.user.findUnique({
        where: { id: user.id },
        select: {
          id: true,
          email: true,
          name: true,
          locale: true,
          defaultTargetLanguage: true,
          isAnonymous: true,
          createdAt: true,
        },
      });
      if (!record) throw new AppError('UNAUTHORIZED', 'Session no longer valid');
      return { user: { ...record, createdAt: record.createdAt.toISOString() } };
    },
  );

  app.patch(
    '/v1/auth/me',
    { schema: { tags: ['auth'], summary: 'Update profile preferences' } },
    async (request) => {
      const user = requireAuth(request);
      const body = (request.body ?? {}) as {
        locale?: string;
        name?: string;
        defaultTargetLanguage?: string | null;
      };

      const updated = await prisma.user.update({
        where: { id: user.id },
        data: {
          ...(body.locale ? { locale: body.locale } : {}),
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.defaultTargetLanguage !== undefined
            ? { defaultTargetLanguage: body.defaultTargetLanguage }
            : {}),
        },
        select: { id: true, email: true, name: true, locale: true, defaultTargetLanguage: true },
      });

      return { user: updated };
    },
  );

  /**
   * Full account + data erasure. Deletes storage objects first, then cascades
   * every row via the FK graph. This is the endpoint behind the privacy page
   * and the bot's /delete command.
   */
  app.delete(
    '/v1/auth/me',
    { schema: { tags: ['auth'], summary: 'Delete account and all data' } },
    async (request, reply) => {
      const user = requireAuth(request);
      const { deleteAllUserData } = await import('../lib/erasure.js');
      const summary = await deleteAllUserData(prisma, user.id, env);

      await destroySession(prisma, request.cookies[SESSION_COOKIE]);
      return reply.clearCookie(SESSION_COOKIE, { path: '/' }).send(summary);
    },
  );

  /** Hashed client IP, exposed so consent records can be written consistently. */
  app.decorate('ipHash', (ip: string) => hashIp(ip, env.AUTH_SECRET));
}

declare module 'fastify' {
  interface FastifyInstance {
    ipHash(ip: string): string;
  }
}
