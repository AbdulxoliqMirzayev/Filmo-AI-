import { z } from 'zod';
import { ERROR_CODES } from './errors.js';
import { JOB_STATUSES, PIPELINE_STAGES } from './stages.js';
import { LANGUAGE_CAPABILITIES, UI_LOCALES } from './languages.js';

const LANGUAGE_CODES = LANGUAGE_CAPABILITIES.map((l) => l.code) as [string, ...string[]];

export const uiLocaleSchema = z.enum(UI_LOCALES);
export const languageCodeSchema = z.enum(LANGUAGE_CODES);
export const jobStatusSchema = z.enum(JOB_STATUSES);
export const pipelineStageSchema = z.enum(PIPELINE_STAGES);
export const errorCodeSchema = z.enum(ERROR_CODES);
export const projectSourceSchema = z.enum(['web', 'telegram', 'api']);

/**
 * Container formats we accept. The list is enforced again server-side with
 * ffprobe — a client-declared MIME type is a hint, never a decision.
 */
export const ACCEPTED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
  'video/x-msvideo',
  'video/mpeg',
] as const;

export const ACCEPTED_VIDEO_EXTENSIONS = [
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.m4v',
  '.mpeg',
  '.mpg',
] as const;

export const consentSchema = z.object({
  contentRights: z.literal(true, {
    errorMap: () => ({ message: 'CONSENT_REQUIRED' }),
  }),
  aiDisclosure: z.literal(true, {
    errorMap: () => ({ message: 'CONSENT_REQUIRED' }),
  }),
});

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------

export const presignUploadRequestSchema = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.string().min(1).max(128),
  sizeBytes: z.number().int().positive(),
});
export type PresignUploadRequest = z.infer<typeof presignUploadRequestSchema>;

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export const createProjectRequestSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  storageKey: z.string().min(1).max(512),
  originalFilename: z.string().min(1).max(255),
  sizeBytes: z.number().int().positive(),
  /** `null` = auto-detect the spoken language. */
  sourceLanguage: languageCodeSchema.nullable().default(null),
  targetLanguage: languageCodeSchema,
  /** Client-side probe result; re-verified server side. */
  clientDurationMs: z.number().int().positive().optional(),
  source: projectSourceSchema.default('web'),
  consent: consentSchema,
});
export type CreateProjectRequest = z.infer<typeof createProjectRequestSchema>;

export const listProjectsQuerySchema = z.object({
  cursor: z.string().max(128).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: jobStatusSchema.optional(),
});
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;

export const startProjectRequestSchema = z
  .object({
    /** Optional speaker -> voice overrides chosen in the wizard. */
    speakerVoices: z.record(z.string().min(1), z.string().min(1)).optional(),
  })
  .default({});
export type StartProjectRequest = z.infer<typeof startProjectRequestSchema>;

export const regenerateRequestSchema = z.object({
  /** Re-dub into a different language, keeping the same source media. */
  targetLanguage: languageCodeSchema.optional(),
  /** Re-run only voice generation onward, reusing the existing translation. */
  fromStage: z.enum(['TRANSLATING', 'GENERATING_VOICES']).default('GENERATING_VOICES'),
  speakerVoices: z.record(z.string().min(1), z.string().min(1)).optional(),
});
export type RegenerateRequest = z.infer<typeof regenerateRequestSchema>;

export const updateSpeakerRequestSchema = z.object({
  voiceId: z.string().min(1).max(64).optional(),
  label: z.string().min(1).max(64).optional(),
});
export type UpdateSpeakerRequest = z.infer<typeof updateSpeakerRequestSchema>;

export const updateTranscriptRequestSchema = z.object({
  segments: z
    .array(
      z.object({
        id: z.string().min(1),
        translatedText: z.string().min(0).max(2_000),
      }),
    )
    .min(1)
    .max(2_000),
});
export type UpdateTranscriptRequest = z.infer<typeof updateTranscriptRequestSchema>;

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const signUpRequestSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(200),
  name: z.string().min(1).max(120).optional(),
  locale: uiLocaleSchema.default('uz'),
});
export type SignUpRequest = z.infer<typeof signUpRequestSchema>;

export const signInRequestSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(200),
});
export type SignInRequest = z.infer<typeof signInRequestSchema>;

// ---------------------------------------------------------------------------
// Domain objects (also used to validate provider output)
// ---------------------------------------------------------------------------

export const transcriptSegmentSchema = z.object({
  id: z.string().min(1),
  speakerId: z.string().min(1),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  sourceText: z.string(),
  translatedText: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const transcriptSchema = z.object({
  language: z.string().min(2).max(8),
  segments: z.array(transcriptSegmentSchema),
});
export type TranscriptPayload = z.infer<typeof transcriptSchema>;

/**
 * Structured Outputs schema for the translation model.
 *
 * `charBudget` is *advisory*: we tell the model roughly how many characters fit
 * inside the original segment's time slot so it self-compresses instead of us
 * time-stretching audio into chipmunk territory later.
 */
export const translationResultSchema = z.object({
  segments: z
    .array(
      z.object({
        id: z.string().min(1),
        translatedText: z.string(),
      }),
    )
    .min(1),
});
export type TranslationResult = z.infer<typeof translationResultSchema>;

/** JSON Schema handed to OpenAI Structured Outputs (strict mode). */
export const TRANSLATION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['segments'],
  properties: {
    segments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'translatedText'],
        properties: {
          id: { type: 'string', description: 'Echo of the input segment id.' },
          translatedText: {
            type: 'string',
            description:
              'Translation that preserves meaning, names, numbers, terminology and tone, ' +
              'compressed to fit the segment time slot.',
          },
        },
      },
    },
  },
} as const;

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

export const telegramSessionStateSchema = z.enum([
  'IDLE',
  'AWAITING_LOCALE',
  'AWAITING_VIDEO',
  'AWAITING_SOURCE_LANGUAGE',
  'AWAITING_TARGET_LANGUAGE',
  'AWAITING_CONSENT',
  'PROCESSING',
  'DONE',
]);
export type TelegramSessionState = z.infer<typeof telegramSessionStateSchema>;

export const telegramSessionDataSchema = z.object({
  state: telegramSessionStateSchema.default('IDLE'),
  locale: uiLocaleSchema.default('uz'),
  fileId: z.string().optional(),
  fileName: z.string().optional(),
  fileSize: z.number().int().nonnegative().optional(),
  sourceLanguage: languageCodeSchema.nullable().optional(),
  targetLanguage: languageCodeSchema.optional(),
  projectId: z.string().optional(),
  statusMessageId: z.number().int().optional(),
  lastProgress: z.number().int().min(0).max(100).optional(),
});
export type TelegramSessionData = z.infer<typeof telegramSessionDataSchema>;

// ---------------------------------------------------------------------------
// Queue payloads
// ---------------------------------------------------------------------------

export const dubJobPayloadSchema = z.object({
  jobId: z.string().min(1),
  projectId: z.string().min(1),
  userId: z.string().min(1),
  /** Resume point after a restart; the worker skips completed stages. */
  resumeFrom: pipelineStageSchema.optional(),
});
export type DubJobPayload = z.infer<typeof dubJobPayloadSchema>;

export const telegramIngestPayloadSchema = z.object({
  telegramUserId: z.string().min(1),
  chatId: z.string().min(1),
  fileId: z.string().min(1),
  fileName: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  sourceLanguage: languageCodeSchema.nullable(),
  targetLanguage: languageCodeSchema,
  locale: uiLocaleSchema,
  statusMessageId: z.number().int().optional(),
});
export type TelegramIngestPayload = z.infer<typeof telegramIngestPayloadSchema>;
