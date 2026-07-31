import { describe, expect, it } from 'vitest';
import { AppError, classifyRetry, httpStatusForError, retryDelayMs, toErrorEnvelope } from '../errors.js';

describe('retry classification', () => {
  it('treats provider faults as transient', () => {
    expect(classifyRetry(new AppError('TTS_FAILED'))).toBe('transient');
    expect(classifyRetry(new AppError('PROVIDER_UNAVAILABLE'))).toBe('transient');
  });

  it('never retries user input errors', () => {
    expect(classifyRetry(new AppError('VIDEO_TOO_LONG'))).toBe('permanent');
    expect(classifyRetry(new AppError('UNSUPPORTED_FORMAT'))).toBe('permanent');
    expect(classifyRetry(new AppError('NO_AUDIO_TRACK'))).toBe('permanent');
  });

  it('classifies HTTP status codes', () => {
    expect(classifyRetry({ status: 429 })).toBe('transient');
    expect(classifyRetry({ status: 503 })).toBe('transient');
    expect(classifyRetry({ status: 400 })).toBe('permanent');
    expect(classifyRetry({ statusCode: 502 })).toBe('transient');
    expect(classifyRetry({ response: { status: 500 } })).toBe('transient');
  });

  it('classifies socket errors', () => {
    expect(classifyRetry(Object.assign(new Error('boom'), { code: 'ECONNRESET' }))).toBe('transient');
    expect(classifyRetry(new Error('request timed out'))).toBe('transient');
    expect(classifyRetry(new Error('unexpected token'))).toBe('permanent');
  });

  it('allows an explicit retryable override', () => {
    expect(classifyRetry(new AppError('RENDER_FAILED', 'x', { retryable: true }))).toBe('transient');
  });
});

describe('retryDelayMs', () => {
  it('grows exponentially and stays under the cap', () => {
    const first = retryDelayMs(1, 1000, 60_000);
    const fourth = retryDelayMs(4, 1000, 60_000);
    expect(first).toBeGreaterThanOrEqual(500);
    expect(first).toBeLessThanOrEqual(1000);
    expect(fourth).toBeGreaterThan(first);
    expect(retryDelayMs(50, 1000, 60_000)).toBeLessThanOrEqual(60_000);
  });
});

describe('error envelope', () => {
  it('exposes code, message and request id but never a stack trace', () => {
    const envelope = toErrorEnvelope(
      new AppError('VIDEO_TOO_LONG', 'too long', { details: { maxDurationSeconds: 300 } }),
      'req-1',
    );
    expect(envelope).toEqual({
      error: {
        code: 'VIDEO_TOO_LONG',
        message: 'too long',
        details: { maxDurationSeconds: 300 },
        requestId: 'req-1',
      },
    });
    expect(JSON.stringify(envelope)).not.toContain('stack');
  });

  it('maps codes to sensible HTTP statuses', () => {
    expect(httpStatusForError('VIDEO_TOO_LONG')).toBe(422);
    expect(httpStatusForError('FILE_TOO_LARGE')).toBe(413);
    expect(httpStatusForError('NOT_FOUND')).toBe(404);
    expect(httpStatusForError('RATE_LIMITED')).toBe(429);
  });
});

describe('AppError.from', () => {
  it('passes AppErrors through untouched', () => {
    const original = new AppError('TTS_FAILED');
    expect(AppError.from(original)).toBe(original);
  });

  it('wraps unknown throwables', () => {
    const wrapped = AppError.from(new Error('kaboom'), 'RENDER_FAILED');
    expect(wrapped.code).toBe('RENDER_FAILED');
    expect(wrapped.message).toBe('kaboom');
  });
});
