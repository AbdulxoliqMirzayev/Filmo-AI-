import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '@filmo/shared';
import type { PrismaClient } from '@filmo/database';
import type { Env } from '@filmo/config';
import {
  SESSION_COOKIE,
  resolveSession,
  verifyInternalToken,
  type SessionUser,
} from '../lib/session.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    isInternal: boolean;
  }
}

/**
 * Authentication for two very different callers:
 *
 *  - **Users** — a session cookie, or `Authorization: Bearer <session token>`
 *    for non-browser clients.
 *  - **Internal services** — the worker and the Telegram bot present
 *    `x-internal-token`, and may then act on behalf of a user via
 *    `x-acting-user`. That header is ONLY honoured for internal callers.
 *
 * Both are resolved in one hook so no route can accidentally skip the check.
 */
export function registerAuth(app: FastifyInstance, prisma: PrismaClient, env: Env): void {
  app.decorateRequest('user', null);
  app.decorateRequest('isInternal', false);

  app.addHook('onRequest', async (request) => {
    request.isInternal = verifyInternalToken(
      headerValue(request, 'x-internal-token'),
      env.INTERNAL_API_TOKEN,
    );

    if (request.isInternal) {
      const actingUserId = headerValue(request, 'x-acting-user');
      if (actingUserId) {
        const user = await prisma.user.findUnique({ where: { id: actingUserId } });
        request.user = user
          ? {
              id: user.id,
              email: user.email,
              name: user.name,
              role: user.role,
              locale: user.locale,
              isAnonymous: user.isAnonymous,
            }
          : null;
      }
      return;
    }

    const cookieToken = request.cookies[SESSION_COOKIE];
    const bearer = headerValue(request, 'authorization')?.replace(/^Bearer\s+/i, '');
    request.user = await resolveSession(prisma, cookieToken ?? bearer);
  });
}

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
}

/** Route guard: a real, signed-in user. */
export function requireAuth(request: FastifyRequest): SessionUser {
  if (!request.user) throw new AppError('UNAUTHORIZED', 'Authentication required');
  return request.user;
}

/** Route guard: worker/bot only. */
export function requireInternal(request: FastifyRequest): void {
  if (!request.isInternal) throw new AppError('FORBIDDEN', 'Internal endpoint');
}
