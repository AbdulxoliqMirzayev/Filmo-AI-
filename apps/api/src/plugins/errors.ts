import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError, httpStatusForError, redact, toErrorEnvelope } from '@filmo/shared';
import type { Logger } from '@filmo/config';

declare module 'fastify' {
  interface FastifyRequest {
    requestId: string;
  }
}

/**
 * Request correlation + the single error exit of the API.
 *
 * Every response carries `x-request-id`; every log line for that request has
 * the same value. When a user reports "it failed at 14:32", one grep finds the
 * whole story.
 *
 * The envelope is uniform: `{ error: { code, message, details?, requestId } }`.
 * Clients switch on `code` and render their own localised message — the server
 * never guesses the user's language, and a stack trace never leaves the process.
 */
export function registerErrorHandling(app: FastifyInstance, logger: Logger): void {
  app.addHook('onRequest', async (request, reply) => {
    const incoming = request.headers['x-request-id'];
    request.requestId =
      typeof incoming === 'string' && incoming.length <= 128 ? incoming : randomUUID();
    reply.header('x-request-id', request.requestId);
  });

  app.addHook('onResponse', async (request, reply) => {
    logger.info('request', {
      requestId: request.requestId,
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
    });
  });

  app.setNotFoundHandler((request, reply) => {
    void reply
      .status(404)
      .send(toErrorEnvelope(new AppError('NOT_FOUND', 'Route not found'), request.requestId));
  });

  app.setErrorHandler((error, request: FastifyRequest, reply: FastifyReply) => {
    const appError = normalise(error);
    const status = httpStatusForError(appError.code);

    const logPayload = {
      requestId: request.requestId,
      code: appError.code,
      method: request.method,
      url: request.url,
      // Redacted so a header or signed URL in the details cannot leak to logs.
      details: redact(appError.details ?? {}),
      err: appError,
    };

    if (status >= 500) logger.error('request failed', logPayload);
    else logger.warn('request rejected', logPayload);

    void reply.status(status).send(toErrorEnvelope(appError, request.requestId));
  });
}

function normalise(error: unknown): AppError {
  if (error instanceof AppError) return error;

  if (error instanceof ZodError) {
    return new AppError('VALIDATION_ERROR', 'Request validation failed', {
      details: {
        issues: error.issues.slice(0, 20).map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }

  const fastifyError = error as { statusCode?: number; code?: string; message?: string };

  if (fastifyError.statusCode === 429 || fastifyError.code === 'FST_ERR_RATE_LIMIT') {
    return new AppError('RATE_LIMITED', 'Too many requests');
  }
  if (fastifyError.statusCode === 413) {
    return new AppError('FILE_TOO_LARGE', 'Payload too large');
  }
  if (fastifyError.statusCode === 400) {
    return new AppError('VALIDATION_ERROR', fastifyError.message ?? 'Bad request');
  }
  if (fastifyError.statusCode === 401) {
    return new AppError('UNAUTHORIZED', 'Authentication required');
  }

  // Anything unrecognised becomes a generic 500 — the real message stays in the
  // server log, not in the response.
  return new AppError('INTERNAL_ERROR', 'Unexpected error', { cause: error });
}
