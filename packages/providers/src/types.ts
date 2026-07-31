import type { TranscriptSegment, VoicePresetInfo } from '@filmo/shared';
import type { UsageSample } from '@filmo/config';

/**
 * Provider-agnostic contracts.
 *
 * The worker only ever talks to these interfaces. Swapping OpenAI for another
 * TTS vendor means writing one adapter — no pipeline code changes. OpenAI is
 * the default implementation, not a hard dependency.
 */

export type ProviderUsage = UsageSample;

export type TranscriptionRequest = {
  audioPath: string;
  /** `null` asks the provider to auto-detect. */
  language: string | null;
  /** Offset added to every returned timestamp, for chunked audio. */
  offsetMs?: number;
  signal?: AbortSignal;
};

export type TranscriptionResult = {
  /** Detected (or echoed) language code. */
  language: string;
  segments: TranscriptSegment[];
  usage: ProviderUsage;
};

export interface TranscriptionProvider {
  readonly name: string;
  /** Plain transcription — no speaker labels. */
  transcribe(request: TranscriptionRequest): Promise<TranscriptionResult>;
  /** Transcription WITH speaker turns. Falls back to a single speaker if the
   *  provider cannot diarize. */
  transcribeWithSpeakers(request: TranscriptionRequest): Promise<TranscriptionResult>;
}

export type TranslationSegmentInput = {
  id: string;
  speakerId: string;
  sourceText: string;
  /** Advisory character budget so the model self-compresses to fit the slot. */
  charBudget: number;
};

export type TranslationRequest = {
  sourceLanguage: string;
  targetLanguage: string;
  segments: TranslationSegmentInput[];
  /** Neighbouring lines given purely as context; not translated again. */
  contextBefore?: string[];
  contextAfter?: string[];
  signal?: AbortSignal;
};

export type TranslationResponse = {
  translations: { id: string; translatedText: string }[];
  usage: ProviderUsage;
};

export interface TranslationProvider {
  readonly name: string;
  translate(request: TranslationRequest): Promise<TranslationResponse>;
}

export type SpeechRequest = {
  text: string;
  /** Provider voice id, e.g. `marin`. */
  voice: string;
  language: string;
  /** Steering hint (tone/pace). Ignored by providers that do not support it. */
  instructions?: string;
  outputPath: string;
  signal?: AbortSignal;
};

export type SpeechResult = {
  path: string;
  sizeBytes: number;
  usage: ProviderUsage;
};

export interface SpeechProvider {
  readonly name: string;
  synthesize(request: SpeechRequest): Promise<SpeechResult>;
  listVoices(): readonly VoicePresetInfo[];
  /** Whether this provider will produce usable speech for a language. */
  supportsLanguage(language: string): boolean;
}

/** Everything the worker needs, bundled. */
export type ProviderBundle = {
  mode: 'openai' | 'mock';
  transcription: TranscriptionProvider;
  translation: TranslationProvider;
  speech: SpeechProvider;
};
