import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@filmo/database';
import { AppError } from '@filmo/shared';
import type { Env } from '@filmo/config';

/**
 * Server-side sessions.
 *
 * The raw token exists in exactly two places: the user's httpOnly cookie and
 * the current request. The database stores only its SHA-256, so a database
 * dump cannot be replayed as a login.
 *
 * This is deliberately a first-party adapter rather than a framework binding —
 * the web app, the Telegram bot and any future mobile client all authenticate
 * against the same API. `docs/architecture.md` explains how to swap in Auth.js
 * if you want social login later; only this file changes.
 */

export const SESSION_COOKIE = 'filmo_session';
const SESSION_TTL_DAYS = 30;

export type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  locale: string;
  isAnonymous: boolean;
};

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createSession(
  prisma: PrismaClient,
  userId: string,
  context: { userAgent?: string | undefined; ip?: string | undefined; authSecret: string },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt,
      ...(context.userAgent ? { userAgent: context.userAgent.slice(0, 255) } : {}),
      // IPs are hashed with the app secret: enough to spot abuse, not enough to
      // reconstruct who was where.
      ...(context.ip ? { ipHash: hashIp(context.ip, context.authSecret) } : {}),
    },
  });

  return { token, expiresAt };
}

export function hashIp(ip: string, secret: string): string {
  return createHash('sha256').update(`${secret}:${ip}`).digest('hex').slice(0, 32);
}

export async function resolveSession(
  prisma: PrismaClient,
  token: string | undefined,
): Promise<SessionUser | null> {
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });

  if (!session || session.expiresAt.getTime() < Date.now()) {
    if (session) {
      await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    }
    return null;
  }

  // Touch at most once a minute — otherwise every request writes to the DB.
  if (Date.now() - session.lastUsedAt.getTime() > 60_000) {
    await prisma.session
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
    locale: session.user.locale,
    isAnonymous: session.user.isAnonymous,
  };
}

export async function destroySession(prisma: PrismaClient, token: string | undefined): Promise<void> {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export function sessionCookieOptions(env: Env, expiresAt: Date) {
  const secure = env.APP_URL.startsWith('https://');
  return {
    path: '/',
    httpOnly: true,
    secure,
    // `lax` still sends the cookie on top-level navigation from the marketing
    // site, while blocking the cross-site POSTs CSRF relies on.
    sameSite: 'lax' as const,
    expires: expiresAt,
  };
}

/**
 * Constant-time comparison for the service-to-service token used by the worker
 * and the Telegram bot when they call the API.
 */
export function verifyInternalToken(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function requireUser(user: SessionUser | null): SessionUser {
  if (!user) throw new AppError('UNAUTHORIZED', 'Authentication required');
  return user;
}
