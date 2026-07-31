import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  AppError,
  OPENAI_VOICE_PRESETS,
  getLanguage,
  normalizeSegments,
  translationResultSchema,
  TRANSLATION_JSON_SCHEMA,
  type TranscriptSegment,
  type VoicePresetInfo,
} from '@filmo/shared';
import { MODEL_SETTINGS, getModelRegistry, loadEnv, type Env } from '@filmo/config';
import { requestWithRetry } from './http.js';
import type {
  SpeechProvider,
  SpeechRequest,
  SpeechResult,
  TranscriptionProvider,
  TranscriptionRequest,
  TranscriptionResult,
  TranslationProvider,
  TranslationRequest,
  TranslationResponse,
} from './types.js';

/**
 * Production OpenAI adapters.
 *
 * Endpoints used (all request-based — the MVP processes uploaded files, so the
 * Realtime API would add latency and complexity for nothing):
 *
 *   POST /audio/transcriptions   transcription + diarization
 *   POST /responses              translation with strict Structured Outputs
 *   POST /audio/speech           TTS
 *
 * Model ids come exclusively from `getModelRegistry()`.
 */

function authHeaders(env: Env): Record<string, string> {
  if (!env.OPENAI_API_KEY) {
    throw new AppError('PROVIDER_UNAVAILABLE', 'OPENAI_API_KEY is not configured');
  }
  return { Authorization: `Bearer ${env.OPENAI_API_KEY}` };
}

// ---------------------------------------------------------------------------
// Transcription + diarization
// ---------------------------------------------------------------------------

type DiarizedSegment = {
  id?: string | number;
  speaker?: string;
  start?: number;
  end?: number;
  text?: string;
};

type TranscriptionApiResponse = {
  text?: string;
  language?: string;
  duration?: number;
  /** `diarized_json` shape. */
  segments?: DiarizedSegment[];
  /** `verbose_json` shape from the timestamp model. */
  words?: { word: string; start: number; end: number }[];
  usage?: { input_tokens?: number; output_tokens?: number; seconds?: number };
};

export class OpenAITranscriptionProvider implements TranscriptionProvider {
  readonly name = 'openai';
  private readonly env: Env;

  constructor(env: Env = loadEnv()) {
    this.env = env;
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResult> {
    const model = getModelRegistry(this.env).transcription;
    return this.call(request, model, {
      responseFormat: MODEL_SETTINGS.transcription.responseFormat,
      diarize: false,
    });
  }

  async transcribeWithSpeakers(request: TranscriptionRequest): Promise<TranscriptionResult> {
    const model = getModelRegistry(this.env).diarization;
    return this.call(request, model, {
      responseFormat: MODEL_SETTINGS.diarization.responseFormat,
      diarize: true,
    });
  }

  private async call(
    request: TranscriptionRequest,
    model: string,
    options: { responseFormat: string; diarize: boolean },
  ): Promise<TranscriptionResult> {
    const startedAt = Date.now();
    const form = new FormData();

    const bytes = await readFile(request.audioPath);
    form.append('file', new Blob([bytes]), basename(request.audioPath));
    form.append('model', model);
    form.append('response_format', options.responseFormat);
    if (request.language) form.append('language', request.language);
    if (options.diarize) {
      // Required by the diarization model for anything over 30 seconds.
      form.append('chunking_strategy', MODEL_SETTINGS.diarization.chunkingStrategy);
    }

    const response = await requestWithRetry(`${this.env.OPENAI_BASE_URL}/audio/transcriptions`, {
      headers: authHeaders(this.env),
      body: form,
      ...(request.signal ? { signal: request.signal } : {}),
      failureCode: options.diarize ? 'DIARIZATION_FAILED' : 'TRANSCRIPTION_FAILED',
      timeoutMs: 10 * 60 * 1000,
    });

    const payload = (await response.json()) as TranscriptionApiResponse;
    const offsetMs = request.offsetMs ?? 0;

    const segments = normalizeSegments(
      toSegments(payload, offsetMs, options.diarize, request.audioPath),
    );

    if (segments.length === 0) {
      throw new AppError(
        options.diarize ? 'DIARIZATION_FAILED' : 'TRANSCRIPTION_FAILED',
        'Provider returned no speech segments',
      );
    }

    return {
      language: payload.language ?? request.language ?? 'en',
      segments,
      usage: {
        provider: this.name,
        model,
        operation: options.diarize ? 'diarization' : 'transcription',
        ...(payload.usage?.seconds !== undefined ? { audioSeconds: payload.usage.seconds } : {}),
        ...(payload.usage?.input_tokens !== undefined
          ? { inputTokens: payload.usage.input_tokens }
          : {}),
        ...(payload.usage?.output_tokens !== undefined
          ? { outputTokens: payload.usage.output_tokens }
          : {}),
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

/**
 * Normalise every response shape into our `TranscriptSegment`.
 *
 * `diarized_json` gives speaker + start/end per turn. Plain `json` gives only
 * `text`, in which case we emit one segment covering the clip and attribute it
 * to a single speaker — honest, and the alignment stage still works.
 */
function toSegments(
  payload: TranscriptionApiResponse,
  offsetMs: number,
  diarize: boolean,
  audioPath: string,
): TranscriptSegment[] {
  const prefix = `${basename(audioPath).replace(/\W+/g, '')}`;

  if (Array.isArray(payload.segments) && payload.segments.length > 0) {
    return payload.segments
      .map((segment, index): TranscriptSegment | null => {
        const text = (segment.text ?? '').trim();
        if (text.length === 0) return null;
        const startMs = Math.round((segment.start ?? 0) * 1000) + offsetMs;
        const endMs = Math.round((segment.end ?? segment.start ?? 0) * 1000) + offsetMs;
        return {
          id: `${prefix}-${index}`,
          speakerId: normalizeSpeakerId(segment.speaker, diarize),
          startMs,
          endMs: Math.max(endMs, startMs + 200),
          sourceText: text,
        };
      })
      .filter((s): s is TranscriptSegment => s !== null);
  }

  const text = (payload.text ?? '').trim();
  if (text.length === 0) return [];

  const durationMs = Math.round((payload.duration ?? 0) * 1000);
  return [
    {
      id: `${prefix}-0`,
      speakerId: 'SPEAKER_00',
      startMs: offsetMs,
      endMs: offsetMs + (durationMs > 0 ? durationMs : Math.max(1_000, text.length * 60)),
      sourceText: text,
    },
  ];
}

/**
 * The provider may return `speaker_1`, `A`, or nothing at all. We map every
 * variant onto our own `SPEAKER_NN` labels so the rest of the system — and the
 * UI colours — never depend on provider formatting.
 */
function normalizeSpeakerId(raw: string | undefined, diarize: boolean): string {
  if (!diarize || !raw) return 'SPEAKER_00';
  const digits = /(\d+)/.exec(raw);
  if (digits?.[1]) return `SPEAKER_${digits[1].padStart(2, '0')}`;
  const letter = raw.trim().toUpperCase().charCodeAt(0) - 65;
  const index = Number.isFinite(letter) && letter >= 0 && letter < 26 ? letter : 0;
  return `SPEAKER_${String(index).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Translation
// ---------------------------------------------------------------------------

type ResponsesApiPayload = {
  output_text?: string;
  output?: {
    type?: string;
    content?: { type?: string; text?: string }[];
  }[];
  usage?: { input_tokens?: number; output_tokens?: number };
};

export class OpenAITranslationProvider implements TranslationProvider {
  readonly name = 'openai';
  private readonly env: Env;

  constructor(env: Env = loadEnv()) {
    this.env = env;
  }

  async translate(request: TranslationRequest): Promise<TranslationResponse> {
    const model = getModelRegistry(this.env).translation;
    const startedAt = Date.now();

    const response = await requestWithRetry(`${this.env.OPENAI_BASE_URL}/responses`, {
      headers: { ...authHeaders(this.env), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: [
          { role: 'system', content: buildSystemPrompt(request) },
          { role: 'user', content: buildUserPrompt(request) },
        ],
        // Strict schema — the model literally cannot return a shape we can't parse.
        text: {
          format: {
            type: 'json_schema',
            name: 'segment_translations',
            strict: true,
            schema: TRANSLATION_JSON_SCHEMA,
          },
        },
        max_output_tokens: MODEL_SETTINGS.translation.maxOutputTokens,
      }),
      ...(request.signal ? { signal: request.signal } : {}),
      failureCode: 'TRANSLATION_FAILED',
    });

    const payload = (await response.json()) as ResponsesApiPayload;
    const text = extractOutputText(payload);

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new AppError('TRANSLATION_FAILED', 'Translation model returned non-JSON output', {
        cause: error,
        retryable: true,
      });
    }

    const result = translationResultSchema.safeParse(parsed);
    if (!result.success) {
      throw new AppError('TRANSLATION_FAILED', 'Translation output failed schema validation', {
        retryable: true,
      });
    }

    // The model must echo every id back. A missing one would silently drop a
    // line from the dub, so we fail loudly instead.
    const returned = new Set(result.data.segments.map((s) => s.id));
    const missing = request.segments.filter((s) => !returned.has(s.id));
    if (missing.length > 0) {
      throw new AppError('TRANSLATION_FAILED', 'Translation omitted segments', {
        retryable: true,
        details: { missingCount: missing.length },
      });
    }

    return {
      translations: result.data.segments,
      usage: {
        provider: this.name,
        model,
        operation: 'translation',
        ...(payload.usage?.input_tokens !== undefined
          ? { inputTokens: payload.usage.input_tokens }
          : {}),
        ...(payload.usage?.output_tokens !== undefined
          ? { outputTokens: payload.usage.output_tokens }
          : {}),
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

function extractOutputText(payload: ResponsesApiPayload): string {
  if (typeof payload.output_text === 'string' && payload.output_text.length > 0) {
    return payload.output_text;
  }
  for (const item of payload.output ?? []) {
    for (const content of item.content ?? []) {
      if (typeof content.text === 'string' && content.text.length > 0) return content.text;
    }
  }
  throw new AppError('TRANSLATION_FAILED', 'Translation model returned an empty response', {
    retryable: true,
  });
}

function buildSystemPrompt(request: TranslationRequest): string {
  const target = getLanguage(request.targetLanguage);
  const targetName = target?.englishName ?? request.targetLanguage;

  return [
    `You translate spoken dialogue for video dubbing into ${targetName}.`,
    '',
    'Rules:',
    '1. Preserve meaning, speaker intent and emotional tone.',
    '2. Keep proper names, brand names and numbers exactly as spoken.',
    '3. Keep domain terminology consistent across the whole transcript.',
    '4. Use natural spoken register, not written/literary register.',
    '5. Respect each segment\'s character budget — the translation must be speakable',
    '   inside the original time slot. Compress by removing filler, never by',
    '   dropping information.',
    '6. Use the surrounding context only to disambiguate; translate ONLY the',
    '   segments given in "segments".',
    '7. Echo every input id back exactly once.',
    target?.tts === 'experimental'
      ? '8. Prefer short, common words — TTS coverage for this language is limited.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildUserPrompt(request: TranslationRequest): string {
  return JSON.stringify(
    {
      sourceLanguage: request.sourceLanguage,
      targetLanguage: request.targetLanguage,
      contextBefore: request.contextBefore ?? [],
      contextAfter: request.contextAfter ?? [],
      segments: request.segments.map((segment) => ({
        id: segment.id,
        speaker: segment.speakerId,
        text: segment.sourceText,
        charBudget: segment.charBudget,
      })),
    },
    null,
    2,
  );
}

// ---------------------------------------------------------------------------
// Speech
// ---------------------------------------------------------------------------

export class OpenAISpeechProvider implements SpeechProvider {
  readonly name = 'openai';
  private readonly env: Env;

  constructor(env: Env = loadEnv()) {
    this.env = env;
  }

  listVoices(): readonly VoicePresetInfo[] {
    return OPENAI_VOICE_PRESETS;
  }

  supportsLanguage(language: string): boolean {
    return getLanguage(language)?.tts !== 'disabled';
  }

  async synthesize(request: SpeechRequest): Promise<SpeechResult> {
    const model = getModelRegistry(this.env).tts;
    const startedAt = Date.now();
    const text = request.text.slice(0, MODEL_SETTINGS.tts.maxInputChars);

    const response = await requestWithRetry(`${this.env.OPENAI_BASE_URL}/audio/speech`, {
      headers: { ...authHeaders(this.env), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: text,
        voice: request.voice,
        // WAV keeps the pipeline lossless until the single final AAC encode.
        response_format: MODEL_SETTINGS.tts.responseFormat,
        ...(request.instructions ? { instructions: request.instructions } : {}),
      }),
      ...(request.signal ? { signal: request.signal } : {}),
      failureCode: 'TTS_FAILED',
      timeoutMs: 3 * 60 * 1000,
    });

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0) {
      throw new AppError('TTS_FAILED', 'Provider returned empty audio', { retryable: true });
    }
    await writeFile(request.outputPath, buffer);

    return {
      path: request.outputPath,
      sizeBytes: buffer.byteLength,
      usage: {
        provider: this.name,
        model,
        operation: 'tts',
        characters: text.length,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}
