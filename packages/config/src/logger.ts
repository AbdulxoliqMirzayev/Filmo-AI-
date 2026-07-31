import { redact } from '@filmo/shared';
import { loadEnv } from './env.js';

/**
 * Dependency-free structured JSON logger.
 *
 * Every line is one JSON object on stdout — which is exactly what Railway,
 * Vercel and every log shipper want. Bindings (requestId, jobId, projectId)
 * are inherited by child loggers so a job's whole life is greppable by one id.
 *
 * Every payload passes through `redact()` before it is serialised, so tokens
 * and signed URLs cannot leak into logs even by accident.
 */

const LEVELS = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
  silent: 100,
} as const;

export type LogLevel = keyof typeof LEVELS;

export type Logger = {
  level: LogLevel;
  child(bindings: Record<string, unknown>): Logger;
  trace(message: string, data?: Record<string, unknown>): void;
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  fatal(message: string, data?: Record<string, unknown>): void;
};

export type LoggerOptions = {
  name: string;
  level?: LogLevel;
  bindings?: Record<string, unknown>;
  /** Injectable for tests. */
  write?: (line: string) => void;
};

export function createLogger(options: LoggerOptions): Logger {
  const level = options.level ?? (loadEnv().LOG_LEVEL as LogLevel);
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  const bindings = options.bindings ?? {};
  const threshold = LEVELS[level] ?? LEVELS.info;

  const emit = (logLevel: Exclude<LogLevel, 'silent'>) => (
    message: string,
    data?: Record<string, unknown>,
  ) => {
    if (LEVELS[logLevel] < threshold) return;

    const payload = {
      time: new Date().toISOString(),
      level: logLevel,
      service: options.name,
      msg: message,
      ...redact(bindings),
      ...(data ? redact(serializeErrors(data)) : {}),
    };

    try {
      write(JSON.stringify(payload));
    } catch {
      // Circular structure or similar — never let logging crash the process.
      write(JSON.stringify({ time: payload.time, level: logLevel, service: options.name, msg: message }));
    }
  };

  return {
    level,
    child(childBindings) {
      return createLogger({
        name: options.name,
        level,
        bindings: { ...bindings, ...childBindings },
        ...(options.write ? { write: options.write } : {}),
      });
    },
    trace: emit('trace'),
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
    fatal: emit('fatal'),
  };
}

/**
 * Errors do not survive JSON.stringify. Flatten them into `{name, message, code}`
 * — note we keep the stack for `error`/`fatal` server logs but it is never sent
 * to a client (see `toErrorEnvelope`).
 */
function serializeErrors(data: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value instanceof Error) {
      const code = (value as unknown as { code?: unknown }).code;
      output[key] = {
        name: value.name,
        message: value.message,
        ...(typeof code === 'string' ? { code } : {}),
        stack: value.stack,
      };
    } else {
      output[key] = value;
    }
  }
  return output;
}

/** No-op logger for tests. */
export const silentLogger: Logger = createLogger({ name: 'test', level: 'silent', write: () => {} });
