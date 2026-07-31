import type { FastifyInstance } from 'fastify';
import { isTerminalStatus, toJobStatusSafe } from '../lib/status.js';
import type { PrismaClient } from '@filmo/database';
import type { Env } from '@filmo/config';
import { requireAuth } from '../plugins/auth.js';
import { getJobForUser } from '../lib/projects.js';
import { readProgress } from '../lib/queue.js';

/**
 * Job status endpoints.
 *
 * Two ways to watch a job, because both surfaces need something different:
 *
 *  - `GET /v1/jobs/:id`         — plain poll. Used by the Telegram bot and as
 *                                 the fallback when SSE is blocked by a proxy.
 *  - `GET /v1/jobs/:id/events`  — Server-Sent Events. Used by the web app so
 *                                 the processing page updates without polling.
 *
 * Progress lives in Postgres (durable) and is mirrored into Redis (fast). A
 * page refresh reads from the database, so progress survives reloads, worker
 * restarts and the user closing their laptop.
 */
export function registerJobRoutes(app: FastifyInstance, prisma: PrismaClient, env: Env): void {
  app.get(
    '/v1/jobs/:id',
    { schema: { tags: ['jobs'], summary: 'Job status and event history' } },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      const job = await getJobForUser(prisma, id, user.id);

      // Redis may be a beat ahead of the DB write; prefer the higher value so
      // the bar never appears to go backwards.
      const cached = await readProgress(id, env);
      if (cached && cached.progress > job.progress && !isTerminalStatus(job.status)) {
        return { ...job, progress: cached.progress };
      }
      return job;
    },
  );

  app.get(
    '/v1/jobs/:id/events',
    {
      schema: {
        tags: ['jobs'],
        summary: 'Server-Sent Events stream of job progress',
        description:
          'Emits `progress` events until the job reaches a terminal state, then `done` and closes.',
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };

      // Authorise BEFORE opening the stream — otherwise we would leak the
      // existence of another user's job through connection behaviour.
      const initial = await getJobForUser(prisma, id, user.id);

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        // Tells nginx/Vercel proxies not to buffer the stream.
        'X-Accel-Buffering': 'no',
      });

      const send = (event: string, data: unknown): void => {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      send('progress', initial);

      if (isTerminalStatus(initial.status)) {
        send('done', { status: initial.status });
        reply.raw.end();
        return reply;
      }

      let lastSignature = `${initial.status}:${initial.progress}`;
      let closed = false;

      const cleanup = (): void => {
        if (closed) return;
        closed = true;
        clearInterval(poll);
        clearInterval(heartbeat);
        reply.raw.end();
      };

      const poll = setInterval(() => {
        void (async () => {
          if (closed) return;
          try {
            const job = await getJobForUser(prisma, id, user.id);
            const signature = `${job.status}:${job.progress}`;
            if (signature !== lastSignature) {
              lastSignature = signature;
              send('progress', job);
            }
            if (isTerminalStatus(job.status)) {
              send('done', { status: job.status, errorCode: job.errorCode });
              cleanup();
            }
          } catch {
            send('error', { code: 'INTERNAL_ERROR' });
            cleanup();
          }
        })();
      }, 1_500);

      // Comment frames keep intermediaries from timing the connection out.
      const heartbeat = setInterval(() => {
        if (!closed) reply.raw.write(': ping\n\n');
      }, 20_000);

      request.raw.on('close', cleanup);
      return reply;
    },
  );
}

export { toJobStatusSafe };
