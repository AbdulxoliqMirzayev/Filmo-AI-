import { loadEnv, type Env } from './env.js';

/**
 * THE ONLY PLACE MODEL IDS EXIST.
 *
 * Nothing else in the monorepo may hardcode a model name — grep for
 * `gpt-` outside this file and `.env.example` should return nothing.
 *
 * Defaults reflect the OpenAI Audio/Responses API as documented at the time of
 * writing (see docs/architecture.md → "Provider notes"):
 *
 *   transcription — `gpt-transcribe`               general file transcription
 *   diarization   — `gpt-4o-transcribe-diarize`    returns diarized_json with
 *                                                  speaker + start/end per turn
 *   timestamps    — `whisper-1`                    verbose_json +
 *                                                  timestamp_granularities:['word']
 *   translation   — `gpt-5.6`                      Responses API, Structured Outputs
 *   tts           — `gpt-4o-mini-tts`              steerable speech via `instructions`
 *
 * All five are overridable per-environment, so upgrading a model is a config
 * change and a redeploy — never a code change.
 */
export type ModelRegistry = {
  transcription: string;
  diarization: string;
  timestamp: string;
  translation: string;
  tts: string;
};

export function getModelRegistry(env: Env = loadEnv()): ModelRegistry {
  return {
    transcription: env.OPENAI_TRANSCRIPTION_MODEL,
    diarization: env.OPENAI_DIARIZATION_MODEL,
    timestamp: env.OPENAI_TIMESTAMP_MODEL,
    translation: env.OPENAI_TRANSLATION_MODEL,
    tts: env.OPENAI_TTS_MODEL,
  };
}

/**
 * Per-task tuning that belongs next to the model choice rather than scattered
 * through the worker.
 */
export const MODEL_SETTINGS = {
  transcription: {
    /** Files longer than 30s need an explicit chunking strategy for diarization. */
    chunkingStrategy: 'auto' as const,
    responseFormat: 'json' as const,
  },
  diarization: {
    /** Only this format carries speaker labels + turn boundaries. */
    responseFormat: 'diarized_json' as const,
    chunkingStrategy: 'auto' as const,
  },
  timestamps: {
    responseFormat: 'verbose_json' as const,
    granularities: ['segment', 'word'] as const,
  },
  translation: {
    /** Segments handed to the model per request — keeps context wide but latency sane. */
    batchSize: 40,
    /** Neighbouring segments included purely as context (not translated again). */
    contextWindow: 3,
    maxOutputTokens: 8_000,
  },
  tts: {
    /** WAV so we can measure duration and concatenate without re-encoding twice. */
    responseFormat: 'wav' as const,
    /** Max characters per speech request. Longer lines are split on punctuation. */
    maxInputChars: 4_000,
  },
} as const;

/**
 * Realtime API is intentionally NOT part of the MVP pipeline: our input is a
 * pre-recorded file, so request-based Audio endpoints are cheaper, more
 * reliable and easier to retry. This descriptor exists so the future
 * "live translation" module has a defined seam to plug into.
 */
export type RealtimeCapability = {
  available: boolean;
  reason: string;
  /** Model id read from env when/if the live module ships. */
  plannedModelEnvVar: 'OPENAI_REALTIME_MODEL';
};

export function getRealtimeCapability(): RealtimeCapability {
  return {
    available: false,
    reason: 'Realtime translation is a planned module; the MVP processes uploaded files only.',
    plannedModelEnvVar: 'OPENAI_REALTIME_MODEL',
  };
}
