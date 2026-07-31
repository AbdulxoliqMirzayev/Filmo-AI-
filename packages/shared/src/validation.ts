import { AppError } from './errors.js';
import { MAX_UPLOAD_BYTES, MAX_VIDEO_DURATION_SECONDS } from './constants.js';
import { ACCEPTED_VIDEO_EXTENSIONS, ACCEPTED_VIDEO_MIME_TYPES } from './schemas.js';
import { checkLanguagePair } from './languages.js';
import { fileExtension } from './format.js';
import type { MediaProbe } from './types.js';

export type MediaLimits = {
  maxDurationSeconds: number;
  maxBytes: number;
};

export const DEFAULT_MEDIA_LIMITS: MediaLimits = {
  maxDurationSeconds: MAX_VIDEO_DURATION_SECONDS,
  maxBytes: MAX_UPLOAD_BYTES,
};

/**
 * Cheap pre-flight run in the browser and at `POST /v1/projects` — before a
 * single byte is uploaded. It is a courtesy check only; `assertProbe` below is
 * the authoritative gate because it uses ffprobe rather than client claims.
 */
export function assertUploadCandidate(
  input: { filename: string; contentType: string; sizeBytes: number },
  limits: MediaLimits = DEFAULT_MEDIA_LIMITS,
): void {
  if (input.sizeBytes > limits.maxBytes) {
    throw new AppError('FILE_TOO_LARGE', 'Uploaded file exceeds the size limit', {
      details: { maxBytes: limits.maxBytes, sizeBytes: input.sizeBytes },
    });
  }

  const extension = fileExtension(input.filename);
  const extensionOk = (ACCEPTED_VIDEO_EXTENSIONS as readonly string[]).includes(extension);
  const mimeOk = (ACCEPTED_VIDEO_MIME_TYPES as readonly string[]).includes(
    input.contentType.toLowerCase(),
  );

  // Either signal may be wrong on its own (browsers lie about MIME for .mkv),
  // so we accept if *either* matches and let ffprobe make the final call.
  if (!extensionOk && !mimeOk) {
    throw new AppError('UNSUPPORTED_FORMAT', 'Unsupported video format', {
      details: { extension, contentType: input.contentType },
    });
  }
}

/**
 * Authoritative media gate. Runs against real ffprobe output, so a file that
 * merely *claims* to be a 10-second mp4 cannot slip past.
 */
export function assertProbe(probe: MediaProbe, limits: MediaLimits = DEFAULT_MEDIA_LIMITS): void {
  if (!probe.hasVideo && !probe.hasAudio) {
    throw new AppError('CORRUPT_MEDIA', 'File contains no decodable streams');
  }
  if (!Number.isFinite(probe.durationMs) || probe.durationMs <= 0) {
    throw new AppError('CORRUPT_MEDIA', 'Could not determine media duration');
  }
  if (!probe.hasAudio) {
    throw new AppError('NO_AUDIO_TRACK', 'Video has no audio track to dub');
  }
  if (probe.durationMs > limits.maxDurationSeconds * 1000) {
    throw new AppError('VIDEO_TOO_LONG', 'Video exceeds the maximum duration', {
      details: {
        maxDurationSeconds: limits.maxDurationSeconds,
        durationSeconds: Math.round(probe.durationMs / 1000),
      },
    });
  }
  if (probe.sizeBytes > limits.maxBytes) {
    throw new AppError('FILE_TOO_LARGE', 'Uploaded file exceeds the size limit', {
      details: { maxBytes: limits.maxBytes, sizeBytes: probe.sizeBytes },
    });
  }
}

export function assertLanguagePair(sourceLanguage: string | null, targetLanguage: string): void {
  const result = checkLanguagePair(sourceLanguage, targetLanguage);
  if (!result.ok) {
    throw new AppError('LANGUAGE_NOT_SUPPORTED', 'Language pair is not supported', {
      details: { sourceLanguage, targetLanguage, reason: result.reason },
    });
  }
}

export function assertOwnership(
  resource: { userId: string } | null | undefined,
  userId: string,
): void {
  if (!resource) throw new AppError('NOT_FOUND', 'Resource not found');
  // Deliberately 404, not 403: an attacker should not be able to probe which
  // project ids exist by watching the status code change.
  if (resource.userId !== userId) throw new AppError('NOT_FOUND', 'Resource not found');
}

export function assertConsent(consent: { contentRights: boolean; aiDisclosure: boolean }): void {
  if (!consent.contentRights || !consent.aiDisclosure) {
    throw new AppError('CONSENT_REQUIRED', 'Content rights and AI disclosure must be accepted');
  }
}

/**
 * Guard against SSRF when we fetch a remote asset (e.g. a Telegram file URL).
 * Only https, only an explicit host allowlist, never a literal IP.
 */
export function assertSafeOutboundUrl(rawUrl: string, allowedHosts: string[]): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Malformed URL');
  }

  if (url.protocol !== 'https:') {
    throw new AppError('VALIDATION_ERROR', 'Only https URLs may be fetched');
  }
  if (url.username || url.password) {
    throw new AppError('VALIDATION_ERROR', 'Credentials in URL are not allowed');
  }
  if (isIpLiteral(url.hostname)) {
    throw new AppError('VALIDATION_ERROR', 'IP literals are not allowed');
  }
  const host = url.hostname.toLowerCase();
  const allowed = allowedHosts.some((h) => host === h || host.endsWith(`.${h}`));
  if (!allowed) {
    throw new AppError('VALIDATION_ERROR', 'Host is not on the outbound allowlist');
  }
  return url;
}

function isIpLiteral(hostname: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.startsWith('[') || hostname.includes(':')) return true;
  return false;
}

/** Fields that must never reach logs, DB event payloads or error responses. */
export const REDACTED_KEYS = [
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'apikey',
  'api_key',
  'openai_api_key',
  'secret',
  'webhooksecret',
  'signedurl',
  'uploadurl',
  'downloadurl',
  'presignedurl',
  's3_secret_access_key',
  's3_access_key_id',
  'telegram_bot_token',
] as const;

const REDACTED_SET = new Set<string>(REDACTED_KEYS);

/** Deep-redact secrets before anything is written to a log or persisted event. */
export function redact<T>(value: T, depth = 0): T {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1)) as unknown as T;

  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_SET.has(key.toLowerCase())) {
      output[key] = '[redacted]';
    } else if (typeof val === 'string' && looksLikeSignedUrl(val)) {
      output[key] = '[redacted-url]';
    } else {
      output[key] = redact(val, depth + 1);
    }
  }
  return output as T;
}

function looksLikeSignedUrl(value: string): boolean {
  return /^https?:\/\//.test(value) && /(X-Amz-Signature|Signature=|token=|sig=)/i.test(value);
}
