/**
 * Error taxonomy.
 *
 * Every user-visible failure is one of these codes. The code is the *only* thing
 * that crosses the wire — messages are looked up per-locale on the client (and
 * mirrored in @filmo/i18n `errors.<CODE>`), so a Telegram user and a web user
 * see the same wording in their own language.
 *
 * Stack traces and provider payloads never leave the server.
 */

export const ERROR_CODES = [
  // --- input validation -----------------------------------------------------
  'VIDEO_TOO_LONG',
  'FILE_TOO_LARGE',
  'UNSUPPORTED_FORMAT',
  'NO_AUDIO_TRACK',
  'CORRUPT_MEDIA',
  'LANGUAGE_NOT_SUPPORTED',
  'CONSENT_REQUIRED',
  'VALIDATION_ERROR',

  // --- pipeline -------------------------------------------------------------
  'AUDIO_EXTRACTION_FAILED',
  'TRANSCRIPTION_FAILED',
  'DIARIZATION_FAILED',
  'TRANSLATION_FAILED',
  'TTS_FAILED',
  'ALIGNMENT_FAILED',
  'MIXING_FAILED',
  'RENDER_FAILED',
  'STORAGE_FAILED',

  // --- lifecycle ------------------------------------------------------------
  'JOB_CANCELLED',
  'JOB_EXPIRED',
  'JOB_NOT_RETRYABLE',

  // --- platform -------------------------------------------------------------
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'PROVIDER_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** HTTP status each code maps to when surfaced through the REST API. */
const HTTP_STATUS: Record<ErrorCode, number> = {
  VIDEO_TOO_LONG: 422,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_FORMAT: 415,
  NO_AUDIO_TRACK: 422,
  CORRUPT_MEDIA: 422,
  LANGUAGE_NOT_SUPPORTED: 422,
  CONSENT_REQUIRED: 422,
  VALIDATION_ERROR: 400,

  AUDIO_EXTRACTION_FAILED: 500,
  TRANSCRIPTION_FAILED: 502,
  DIARIZATION_FAILED: 502,
  TRANSLATION_FAILED: 502,
  TTS_FAILED: 502,
  ALIGNMENT_FAILED: 500,
  MIXING_FAILED: 500,
  RENDER_FAILED: 500,
  STORAGE_FAILED: 500,

  JOB_CANCELLED: 409,
  JOB_EXPIRED: 410,
  JOB_NOT_RETRYABLE: 409,

  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  QUOTA_EXCEEDED: 429,
  PROVIDER_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

export function httpStatusForError(code: ErrorCode): number {
  return HTTP_STATUS[code] ?? 500;
}

/**
 * Application error carrying a stable code + safe, structured details.
 * `details` is assumed to be user-safe (limits, language codes...) — never put
 * provider responses, URLs or tokens in it.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly retryable: boolean;
  override readonly cause: unknown;

  constructor(
    code: ErrorCode,
    message?: string,
    options: { details?: Record<string, unknown>; retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message ?? code);
    this.name = 'AppError';
    this.code = code;
    this.details = options.details;
    this.retryable = options.retryable ?? DEFAULT_RETRYABLE.has(code);
    this.cause = options.cause;
  }

  static from(error: unknown, fallback: ErrorCode = 'INTERNAL_ERROR'): AppError {
    if (error instanceof AppError) return error;
    const message = error instanceof Error ? error.message : String(error);
    return new AppError(fallback, message, { cause: error });
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details };
  }
}

/**
 * Codes that represent *transient* faults. Only these are ever retried, and only
 * with exponential backoff — retrying a `VIDEO_TOO_LONG` would just burn money.
 */
const DEFAULT_RETRYABLE = new Set<ErrorCode>([
  'TRANSCRIPTION_FAILED',
  'DIARIZATION_FAILED',
  'TRANSLATION_FAILED',
  'TTS_FAILED',
  'STORAGE_FAILED',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
]);

export type RetryClass = 'transient' | 'permanent';

/**
 * Classify an arbitrary thrown value into transient vs permanent.
 * Network/socket errors and 429/5xx from providers count as transient even when
 * they arrive as plain `Error`s.
 */
export function classifyRetry(error: unknown): RetryClass {
  if (error instanceof AppError) return error.retryable ? 'transient' : 'permanent';

  const status = extractStatus(error);
  if (status !== undefined) {
    if (status === 408 || status === 409 || status === 425 || status === 429) return 'transient';
    if (status >= 500) return 'transient';
    return 'permanent';
  }

  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && TRANSIENT_SYSCALLS.has(code)) return 'transient';

  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (/timeout|timed out|socket hang up|network|temporarily/.test(message)) return 'transient';

  return 'permanent';
}

const TRANSIENT_SYSCALLS = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function extractStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate =
    (error as { status?: unknown }).status ??
    (error as { statusCode?: unknown }).statusCode ??
    (error as { response?: { status?: unknown } }).response?.status;
  return typeof candidate === 'number' ? candidate : undefined;
}

/** Full-jitter exponential backoff, capped. */
export function retryDelayMs(attempt: number, baseMs = 1_000, maxMs = 60_000): number {
  const exponential = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exponential / 2 + Math.random() * (exponential / 2));
}

/** Standard error envelope returned by every REST endpoint. */
export type ErrorEnvelope = {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
  };
};

export function toErrorEnvelope(error: AppError, requestId?: string): ErrorEnvelope {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      ...(requestId ? { requestId } : {}),
    },
  };
}
