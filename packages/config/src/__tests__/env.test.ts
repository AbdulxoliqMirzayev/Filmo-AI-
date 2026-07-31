import { afterEach, describe, expect, it } from 'vitest';
import { envSchema, loadEnv, resetEnvCache } from '../env.js';
import { getModelRegistry } from '../models.js';

afterEach(() => resetEnvCache());

const productionBase = {
  NODE_ENV: 'production',
  AUTH_SECRET: 'a'.repeat(40),
  INTERNAL_API_TOKEN: 'b'.repeat(40),
  CORS_ALLOWED_ORIGINS: 'https://filmo.ai',
  STORAGE_DRIVER: 's3',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  PROVIDER_MODE: 'mock',
};

describe('env schema', () => {
  it('applies safe development defaults', () => {
    const env = envSchema.parse({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.PROVIDER_MODE).toBe('mock');
    expect(env.MAX_VIDEO_DURATION_SECONDS).toBe(300);
    expect(env.STORAGE_DRIVER).toBe('local');
  });

  it('parses the CORS allowlist from a comma separated string', () => {
    const env = envSchema.parse({ CORS_ALLOWED_ORIGINS: 'https://a.com, https://b.com ' });
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
  });

  it('accepts a well-formed production config', () => {
    expect(envSchema.safeParse(productionBase).success).toBe(true);
  });

  it('refuses to boot production with a placeholder AUTH_SECRET', () => {
    const result = envSchema.safeParse({ ...productionBase, AUTH_SECRET: 'dev-only-insecure-x-y-z' });
    expect(result.success).toBe(false);
  });

  it('refuses local disk storage in production', () => {
    const result = envSchema.safeParse({ ...productionBase, STORAGE_DRIVER: 'local' });
    expect(result.success).toBe(false);
  });

  it('requires an OpenAI key when PROVIDER_MODE=openai', () => {
    const result = envSchema.safeParse({ ...productionBase, PROVIDER_MODE: 'openai' });
    expect(result.success).toBe(false);
    expect(
      envSchema.safeParse({ ...productionBase, PROVIDER_MODE: 'openai', OPENAI_API_KEY: 'sk-x' })
        .success,
    ).toBe(true);
  });

  it('requires an explicit CORS allowlist in production', () => {
    const result = envSchema.safeParse({ ...productionBase, CORS_ALLOWED_ORIGINS: '' });
    expect(result.success).toBe(false);
  });

  it('reports every offending variable at once', () => {
    expect(() =>
      loadEnv({ NODE_ENV: 'production', AUTH_SECRET: 'short' } as NodeJS.ProcessEnv),
    ).toThrow(/Invalid environment configuration/);
  });
});

describe('model registry', () => {
  it('reads every model id from the environment', () => {
    const env = envSchema.parse({
      OPENAI_TRANSCRIPTION_MODEL: 'm-transcribe',
      OPENAI_DIARIZATION_MODEL: 'm-diarize',
      OPENAI_TIMESTAMP_MODEL: 'm-timestamp',
      OPENAI_TRANSLATION_MODEL: 'm-translate',
      OPENAI_TTS_MODEL: 'm-tts',
    });

    expect(getModelRegistry(env)).toEqual({
      transcription: 'm-transcribe',
      diarization: 'm-diarize',
      timestamp: 'm-timestamp',
      translation: 'm-translate',
      tts: 'm-tts',
    });
  });

  it('has a default for every task so a fresh clone runs', () => {
    const registry = getModelRegistry(envSchema.parse({}));
    for (const value of Object.values(registry)) {
      expect(value.length).toBeGreaterThan(0);
    }
  });
});
