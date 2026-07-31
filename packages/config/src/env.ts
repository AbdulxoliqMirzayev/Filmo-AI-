import { existsSync } from 'node:fs';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

/**
 * Single source of truth for runtime configuration.
 *
 * Rules enforced here:
 *  - Model ids live in exactly one place (see `models.ts`), read from env.
 *  - Secrets are never defaulted to a real value; production refuses to boot
 *    with placeholder secrets.
 *  - Every service imports `loadEnv()`; nothing reads `process.env` directly.
 */

let dotenvLoaded = false;

/** Walk up from cwd to find the monorepo root `.env`. */
function loadRootDotenv(): void {
  if (dotenvLoaded) return;
  dotenvLoaded = true;

  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(dir, '.env');
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // A local .env in the service directory wins over the root one.
  const local = path.join(process.cwd(), '.env.local');
  if (existsSync(local)) loadDotenv({ path: local, override: true });
}

const booleanish = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    APP_URL: z.string().url().default('http://localhost:3000'),
    API_URL: z.string().url().default('http://localhost:4000'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    DATABASE_URL: z.string().min(1).default('postgresql://filmo:filmo@localhost:5432/filmo?schema=public'),
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

    // --- providers ---------------------------------------------------------
    PROVIDER_MODE: z.enum(['openai', 'mock']).default('mock'),
    OPENAI_API_KEY: optionalString,
    OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    OPENAI_TRANSCRIPTION_MODEL: z.string().min(1).default('gpt-transcribe'),
    OPENAI_DIARIZATION_MODEL: z.string().min(1).default('gpt-4o-transcribe-diarize'),
    OPENAI_TIMESTAMP_MODEL: z.string().min(1).default('whisper-1'),
    OPENAI_TRANSLATION_MODEL: z.string().min(1).default('gpt-5.6'),
    OPENAI_TTS_MODEL: z.string().min(1).default('gpt-4o-mini-tts'),

    // --- storage -----------------------------------------------------------
    STORAGE_DRIVER: z.enum(['s3', 'local']).default('local'),
    LOCAL_STORAGE_DIR: z.string().default('./.storage'),
    S3_ENDPOINT: optionalString,
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().default('filmo-media'),
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    S3_PUBLIC_BASE_URL: optionalString,
    S3_FORCE_PATH_STYLE: booleanish.default(true),

    // --- telegram ----------------------------------------------------------
    TELEGRAM_BOT_TOKEN: optionalString,
    TELEGRAM_WEBHOOK_SECRET: optionalString,
    TELEGRAM_WEBHOOK_URL: optionalString,
    TELEGRAM_MODE: z.enum(['polling', 'webhook']).default('polling'),

    // --- security ----------------------------------------------------------
    AUTH_SECRET: z.string().min(16).default('dev-only-insecure-auth-secret-change-me'),
    INTERNAL_API_TOKEN: z.string().min(8).default('dev-only-internal-token'),
    CORS_ALLOWED_ORIGINS: csv,
    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(604_800).default(3_600),
    MEDIA_RETENTION_HOURS: z.coerce.number().int().min(1).max(8_760).default(72),

    // --- media limits ------------------------------------------------------
    MAX_VIDEO_DURATION_SECONDS: z.coerce.number().int().min(1).max(3_600).default(300),
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).default(500 * 1024 * 1024),
    FFMPEG_PATH: optionalString,
    FFPROBE_PATH: optionalString,

    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).default(60_000),
    ANONYMOUS_DEMO_QUOTA: z.coerce.number().int().min(0).default(1),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;

    // Production must not run on development placeholders.
    if (env.AUTH_SECRET.startsWith('dev-only') || env.AUTH_SECRET.includes('change-me')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_SECRET'],
        message: 'AUTH_SECRET must be a real random secret in production',
      });
    }
    if (env.INTERNAL_API_TOKEN.startsWith('dev-only') || env.INTERNAL_API_TOKEN.includes('change-me')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['INTERNAL_API_TOKEN'],
        message: 'INTERNAL_API_TOKEN must be a real random secret in production',
      });
    }
    if (env.PROVIDER_MODE === 'openai' && !env.OPENAI_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_API_KEY'],
        message: 'OPENAI_API_KEY is required when PROVIDER_MODE=openai',
      });
    }
    if (env.STORAGE_DRIVER === 'local') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STORAGE_DRIVER'],
        message:
          'STORAGE_DRIVER=local is not allowed in production — containers have ephemeral disks. Use s3.',
      });
    }
    if (env.STORAGE_DRIVER === 's3' && (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['S3_ACCESS_KEY_ID'],
        message: 'S3 credentials are required when STORAGE_DRIVER=s3',
      });
    }
    if (env.CORS_ALLOWED_ORIGINS.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'CORS_ALLOWED_ORIGINS must be an explicit allowlist in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

/**
 * Parse and cache the environment. Throws a readable aggregate error listing
 * every offending variable rather than dying on the first one.
 */
export function loadEnv(overrides: NodeJS.ProcessEnv = process.env): Env {
  if (cached && overrides === process.env) return cached;

  loadRootDotenv();
  const result = envSchema.safeParse({ ...process.env, ...overrides });

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  if (overrides === process.env) cached = result.data;
  return result.data;
}

/** Test helper — forget the memoised env. */
export function resetEnvCache(): void {
  cached = null;
  dotenvLoaded = false;
}

export function isProduction(env: Env = loadEnv()): boolean {
  return env.NODE_ENV === 'production';
}
