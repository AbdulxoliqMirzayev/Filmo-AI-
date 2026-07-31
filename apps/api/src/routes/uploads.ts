import type { FastifyInstance } from 'fastify';
import {
  assertUploadCandidate,
  presignUploadRequestSchema,
  type MediaLimits,
} from '@filmo/shared';
import { buildStorageKey, getStorage } from '@filmo/media';
import type { Env } from '@filmo/config';
import { requireAuth } from '../plugins/auth.js';
import { jsonSchema } from '../lib/openapi.js';

/**
 * Presigned upload.
 *
 * The browser uploads straight to object storage — the file never passes
 * through the API process. That is what keeps the API deployable on small
 * instances and is why a 500 MB upload does not tie up a Node event loop.
 *
 * The returned key is random, so possessing a filename never lets you guess
 * another user's object.
 */
export function registerUploadRoutes(app: FastifyInstance, env: Env): void {
  const limits: MediaLimits = {
    maxDurationSeconds: env.MAX_VIDEO_DURATION_SECONDS,
    maxBytes: env.MAX_UPLOAD_BYTES,
  };

  app.post(
    '/v1/uploads/presign',
    {
      schema: {
        tags: ['uploads'],
        summary: 'Get a presigned URL for uploading the original video',
        body: jsonSchema(presignUploadRequestSchema),
      },
      config: { rateLimit: { max: 30, timeWindow: '10 minutes' } },
    },
    async (request) => {
      const user = requireAuth(request);
      const body = presignUploadRequestSchema.parse(request.body);

      // Cheap pre-flight: reject obviously wrong files before we hand out a URL.
      // ffprobe in the worker remains the authoritative gate.
      assertUploadCandidate(body, limits);

      const storageKey = buildStorageKey(`uploads/${user.id}`, body.filename);
      const presigned = await getStorage(env).presignUpload({
        storageKey,
        contentType: body.contentType,
        maxBytes: limits.maxBytes,
        ttlSeconds: Math.min(env.SIGNED_URL_TTL_SECONDS, 3_600),
      });

      return presigned;
    },
  );

  /** Client-visible limits, so the browser enforces the same numbers we do. */
  app.get(
    '/v1/uploads/limits',
    { schema: { tags: ['uploads'], summary: 'Upload limits' } },
    async () => ({
      maxDurationSeconds: limits.maxDurationSeconds,
      maxBytes: limits.maxBytes,
      acceptedMimeTypes: [
        'video/mp4',
        'video/quicktime',
        'video/x-matroska',
        'video/webm',
        'video/x-msvideo',
        'video/mpeg',
      ],
      acceptedExtensions: ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.mpeg', '.mpg'],
    }),
  );
}
