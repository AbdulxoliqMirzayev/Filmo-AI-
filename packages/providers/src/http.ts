import { AppError, classifyRetry, retryDelayMs, type ErrorCode } from '@filmo/shared';

/**
 * Minimal HTTP layer for provider calls.
 *
 * We use `fetch` directly rather than the vendor SDK so that:
 *  - retry/backoff policy is ours and consistent across providers,
 *  - errors are normalised into `AppError` with a stable code,
 *  - `Retry-After` is honoured instead of hammering a rate-limited endpoint.
 */

export type RequestOptions = {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: BodyInit;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Error code raised when every attempt fails. */
  failureCode: ErrorCode;
};

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 3;

export async function requestWithRetry(
  url: string,
  options: RequestOptions,
): Promise<Response> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await fetch(url, {
        method: options.method ?? 'POST',
        ...(options.headers ? { headers: options.headers } : {}),
        ...(options.body ? { body: options.body } : {}),
        signal: controller.signal,
      });

      if (response.ok) return response;

      const detail = await safeReadError(response);
      const error = new AppError(options.failureCode, `Provider returned ${response.status}`, {
        retryable: response.status === 429 || response.status >= 500,
        details: { status: response.status },
        cause: detail,
      });

      if (attempt >= maxAttempts || classifyRetry({ status: response.status }) === 'permanent') {
        throw error;
      }

      lastError = error;
      await sleep(retryAfterMs(response) ?? retryDelayMs(attempt));
    } catch (error) {
      if (options.signal?.aborted) {
        throw new AppError('JOB_CANCELLED', 'Provider call cancelled');
      }
      if (error instanceof AppError && attempt >= maxAttempts) throw error;
      if (classifyRetry(error) === 'permanent') {
        throw error instanceof AppError
          ? error
          : new AppError(options.failureCode, describe(error), { cause: error });
      }
      lastError = error;
      if (attempt >= maxAttempts) break;
      await sleep(retryDelayMs(attempt));
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  throw lastError instanceof AppError
    ? lastError
    : new AppError(options.failureCode, describe(lastError), {
        retryable: true,
        cause: lastError,
      });
}

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(60_000, seconds * 1000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, Math.min(60_000, date - Date.now())) : null;
}

async function safeReadError(response: Response): Promise<string> {
  try {
    const text = await response.text();
    // Truncated and kept server-side only — provider payloads never reach users.
    return text.slice(0, 500);
  } catch {
    return '';
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Provider request failed';
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
