import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Bot } from 'grammy';
import { AppError, TELEGRAM_LIMITS, assertSafeOutboundUrl, sanitizeFilename } from '@filmo/shared';
import type { Env } from '@filmo/config';
import type { ApiClient } from './api-client.js';

/**
 * Move a Telegram file into object storage.
 *
 * The bot is the only process holding the file token, so this hop cannot happen
 * in the worker. We stream through a temp file rather than buffering: a 20 MB
 * video should not sit in the heap of a small container.
 *
 * The download URL is checked against an outbound allowlist before we fetch it
 * — `getFile` returns a URL, and blindly fetching a URL a remote service hands
 * you is exactly how SSRF happens.
 */
const TELEGRAM_FILE_HOSTS = ['api.telegram.org'];

export type IngestInput = {
  bot: Bot;
  env: Env;
  api: ApiClient;
  userId: string;
  fileId: string;
  fileName: string;
};

export type IngestResult = {
  storageKey: string;
  sizeBytes: number;
  fileName: string;
};

export async function ingestTelegramFile(input: IngestInput): Promise<IngestResult> {
  const file = await input.bot.api.getFile(input.fileId);

  if (!file.file_path) {
    throw new AppError('STORAGE_FAILED', 'Telegram did not return a file path');
  }
  if ((file.file_size ?? 0) > TELEGRAM_LIMITS.downloadBytes) {
    throw new AppError('FILE_TOO_LARGE', 'File exceeds the Telegram download limit', {
      details: { maxBytes: TELEGRAM_LIMITS.downloadBytes },
    });
  }

  const rawUrl = `https://api.telegram.org/file/bot${input.env.TELEGRAM_BOT_TOKEN}/${file.file_path}`;
  const url = assertSafeOutboundUrl(rawUrl, TELEGRAM_FILE_HOSTS);

  const workDir = await mkdtemp(path.join(tmpdir(), 'filmo-tg-'));
  const fileName = sanitizeFilename(input.fileName || 'video.mp4');
  const localPath = path.join(workDir, fileName);

  try {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new AppError('STORAGE_FAILED', `Telegram file download failed (${response.status})`, {
        retryable: response.status >= 500,
      });
    }

    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(localPath));
    const stats = await stat(localPath);

    if (stats.size === 0) {
      throw new AppError('CORRUPT_MEDIA', 'Downloaded file is empty');
    }

    // Same presign endpoint the browser uses — one upload path for both surfaces.
    const presigned = await input.api.presignUpload(input.userId, {
      filename: fileName,
      contentType: guessContentType(fileName),
      sizeBytes: stats.size,
    });

    const upload = await fetch(presigned.uploadUrl, {
      method: presigned.method,
      headers: presigned.headers,
      body: Readable.toWeb(
        (await import('node:fs')).createReadStream(localPath),
      ) as unknown as BodyInit,
      // Node requires this for a streaming request body.
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });

    if (!upload.ok) {
      throw new AppError('STORAGE_FAILED', `Upload to storage failed (${upload.status})`, {
        retryable: upload.status >= 500,
      });
    }

    return { storageKey: presigned.storageKey, sizeBytes: stats.size, fileName };
  } finally {
    // Temp files are removed on success AND failure — a bot that leaks 20 MB
    // per failed job fills its disk in a day.
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function guessContentType(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.avi': 'video/x-msvideo',
  };
  return map[extension] ?? 'video/mp4';
}
