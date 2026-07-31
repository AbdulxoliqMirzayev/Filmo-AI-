import { describe, expect, it } from 'vitest';
import {
  assertLanguagePair,
  assertOwnership,
  assertProbe,
  assertSafeOutboundUrl,
  assertUploadCandidate,
  redact,
} from '../validation.js';
import { AppError } from '../errors.js';
import type { MediaProbe } from '../types.js';

const probe = (over: Partial<MediaProbe> = {}): MediaProbe => ({
  durationMs: 60_000,
  container: 'mov,mp4,m4a',
  videoCodec: 'h264',
  audioCodec: 'aac',
  width: 1920,
  height: 1080,
  frameRate: 30,
  hasAudio: true,
  hasVideo: true,
  sizeBytes: 10_000_000,
  bitrate: 2_000_000,
  ...over,
});

const codeOf = (fn: () => void): string => {
  try {
    fn();
    return 'NO_ERROR';
  } catch (error) {
    return error instanceof AppError ? error.code : 'NOT_APP_ERROR';
  }
};

describe('duration validation', () => {
  it('accepts a 5 minute video exactly at the limit', () => {
    expect(codeOf(() => assertProbe(probe({ durationMs: 300_000 })))).toBe('NO_ERROR');
  });

  it('rejects anything longer than 5 minutes', () => {
    expect(codeOf(() => assertProbe(probe({ durationMs: 300_001 })))).toBe('VIDEO_TOO_LONG');
  });

  it('rejects a video with no audio track', () => {
    expect(codeOf(() => assertProbe(probe({ hasAudio: false })))).toBe('NO_AUDIO_TRACK');
  });

  it('rejects media with no decodable streams', () => {
    expect(codeOf(() => assertProbe(probe({ hasAudio: false, hasVideo: false })))).toBe(
      'CORRUPT_MEDIA',
    );
  });

  it('rejects an unreadable duration', () => {
    expect(codeOf(() => assertProbe(probe({ durationMs: 0 })))).toBe('CORRUPT_MEDIA');
  });

  it('rejects oversize files', () => {
    expect(codeOf(() => assertProbe(probe({ sizeBytes: 10 ** 12 })))).toBe('FILE_TOO_LARGE');
  });
});

describe('upload pre-flight', () => {
  it('accepts a normal mp4', () => {
    expect(
      codeOf(() =>
        assertUploadCandidate({ filename: 'clip.mp4', contentType: 'video/mp4', sizeBytes: 1000 }),
      ),
    ).toBe('NO_ERROR');
  });

  it('accepts .mkv even when the browser sends a useless MIME type', () => {
    expect(
      codeOf(() =>
        assertUploadCandidate({
          filename: 'clip.mkv',
          contentType: 'application/octet-stream',
          sizeBytes: 1000,
        }),
      ),
    ).toBe('NO_ERROR');
  });

  it('rejects a non-video extension with a non-video MIME type', () => {
    expect(
      codeOf(() =>
        assertUploadCandidate({ filename: 'notes.pdf', contentType: 'application/pdf', sizeBytes: 10 }),
      ),
    ).toBe('UNSUPPORTED_FORMAT');
  });
});

describe('language pair validation', () => {
  it('passes for a supported pair', () => {
    expect(codeOf(() => assertLanguagePair('en', 'ru'))).toBe('NO_ERROR');
  });

  it('fails for a disabled target', () => {
    expect(codeOf(() => assertLanguagePair('en', 'tk'))).toBe('LANGUAGE_NOT_SUPPORTED');
  });
});

describe('ownership authorization', () => {
  it('allows the owner through', () => {
    expect(codeOf(() => assertOwnership({ userId: 'u1' }, 'u1'))).toBe('NO_ERROR');
  });

  it('hides another user resource behind a 404, not a 403', () => {
    expect(codeOf(() => assertOwnership({ userId: 'u1' }, 'u2'))).toBe('NOT_FOUND');
  });

  it('treats a missing resource the same way', () => {
    expect(codeOf(() => assertOwnership(null, 'u1'))).toBe('NOT_FOUND');
  });
});

describe('SSRF guard', () => {
  const allow = ['api.telegram.org'];

  it('allows an allowlisted https host', () => {
    expect(assertSafeOutboundUrl('https://api.telegram.org/file/bot123/x.mp4', allow).hostname).toBe(
      'api.telegram.org',
    );
  });

  it('blocks plain http', () => {
    expect(codeOf(() => assertSafeOutboundUrl('http://api.telegram.org/x', allow))).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('blocks IP literals and link-local metadata endpoints', () => {
    expect(codeOf(() => assertSafeOutboundUrl('https://169.254.169.254/latest/meta-data', allow))).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('blocks hosts outside the allowlist', () => {
    expect(codeOf(() => assertSafeOutboundUrl('https://evil.example.com/x', allow))).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('blocks embedded credentials', () => {
    expect(codeOf(() => assertSafeOutboundUrl('https://a:b@api.telegram.org/x', allow))).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('log redaction', () => {
  it('redacts secret keys at any depth', () => {
    const output = redact({
      user: 'u1',
      nested: { authorization: 'Bearer abc', apiKey: 'sk-123' },
    });
    expect(output.nested.authorization).toBe('[redacted]');
    expect(output.nested.apiKey).toBe('[redacted]');
    expect(output.user).toBe('u1');
  });

  it('redacts signed URLs even under an innocent key name', () => {
    const output = redact({ location: 'https://s3.example.com/a.mp4?X-Amz-Signature=deadbeef' });
    expect(output.location).toBe('[redacted-url]');
  });

  it('leaves plain URLs alone', () => {
    const output = redact({ site: 'https://filmo.ai/docs' });
    expect(output.site).toBe('https://filmo.ai/docs');
  });
});
