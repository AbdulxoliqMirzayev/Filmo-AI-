import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { AppError } from '@filmo/shared';
import { LocalStorageDriver, getStorage } from '@filmo/media';
import type { Env, Logger } from '@filmo/config';

/**
 * Serves the `local` storage driver's signed URLs.
 *
 * DEV ONLY. It is registered only when STORAGE_DRIVER=local, and `loadEnv`
 * refuses to accept that setting in production — so this route cannot exist on
 * a production deployment.
 *
 * It still verifies the HMAC and expiry, so local development exercises the
 * same expiring-URL semantics as S3 rather than pretending they do not exist.
 */
export function registerLocalStorageRoutes(app: FastifyInstance, env: Env, logger: Logger): void {
  if (env.STORAGE_DRIVER !== 'local') return;

  const storage = getStorage(env);
  if (!(storage instanceof LocalStorageDriver)) return;

  logger.warn('local storage route enabled — development only', {
    dir: env.LOCAL_STORAGE_DIR,
  });

  const parse = (request: { params: unknown; query: unknown }) => {
    const params = request.params as { '*': string };
    const query = request.query as { expires?: string; sig?: string };
    const storageKey = decodeURI(params['*'] ?? '');
    const expires = Number(query.expires);
    const signature = query.sig ?? '';
    return { storageKey, expires, signature };
  };

  app.put(
    '/v1/local-storage/*',
    {
      schema: { hide: true },
      bodyLimit: env.MAX_UPLOAD_BYTES,
    },
    async (request, reply) => {
      const { storageKey, expires, signature } = parse(request);
      if (!(await storage.verify(storageKey, expires, signature))) {
        throw new AppError('FORBIDDEN', 'Invalid or expired upload URL');
      }

      const target = storage.localPath(storageKey);
      await mkdir(path.dirname(target), { recursive: true });
      await pipeline(request.raw, createWriteStream(target));

      return reply.status(200).send({ ok: true, storageKey });
    },
  );

  app.get('/v1/local-storage/*', { schema: { hide: true } }, async (request, reply) => {
    const { storageKey, expires, signature } = parse(request);
    if (!(await storage.verify(storageKey, expires, signature))) {
      throw new AppError('FORBIDDEN', 'Invalid or expired download URL');
    }

    const target = storage.localPath(storageKey);
    let stats;
    try {
      stats = await stat(target);
    } catch {
      throw new AppError('NOT_FOUND', 'Object not found');
    }

    return reply
      .header('Content-Type', guessContentType(storageKey))
      .header('Content-Length', String(stats.size))
      .header('Cache-Control', 'private, max-age=60')
      .send(createReadStream(target));
  });
}

function guessContentType(storageKey: string): string {
  const extension = path.extname(storageKey).toLowerCase();
  const map: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
  };
  return map[extension] ?? 'application/octet-stream';
}
