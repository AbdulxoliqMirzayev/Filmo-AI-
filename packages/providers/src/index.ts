import { loadEnv, type Env } from '@filmo/config';
import { getLanguage } from '@filmo/shared';
import {
  OpenAISpeechProvider,
  OpenAITranscriptionProvider,
  OpenAITranslationProvider,
} from './openai.js';
import { MockSpeechProvider, MockTranscriptionProvider, MockTranslationProvider } from './mock.js';
import type { ProviderBundle } from './types.js';

export * from './types.js';
export * from './openai.js';
export * from './mock.js';
export { requestWithRetry } from './http.js';

/**
 * Adapter factory.
 *
 * `PROVIDER_MODE` decides which implementations the worker gets. OpenAI is the
 * default *production* provider; `mock` exists so the whole pipeline can be
 * exercised offline. The mode travels with the job (stored on the project as
 * `demoMode`) so a demo result is always labelled as such in the UI.
 */
export function createProviders(env: Env = loadEnv()): ProviderBundle {
  if (env.PROVIDER_MODE === 'openai') {
    return {
      mode: 'openai',
      transcription: new OpenAITranscriptionProvider(env),
      translation: new OpenAITranslationProvider(env),
      speech: new OpenAISpeechProvider(env),
    };
  }

  return {
    mode: 'mock',
    transcription: new MockTranscriptionProvider(),
    translation: new MockTranslationProvider(),
    speech: new MockSpeechProvider(),
  };
}

/**
 * Runtime capability check for a language, combining the static registry with
 * what the *active* provider can actually do. This is what lets `uz` run in
 * `experimental` mode rather than being hardcoded anywhere.
 */
export function resolveTtsCapability(
  language: string,
  bundle: ProviderBundle,
): 'supported' | 'experimental' | 'disabled' {
  const declared = getLanguage(language)?.tts ?? 'disabled';
  if (declared === 'disabled') return 'disabled';
  if (!bundle.speech.supportsLanguage(language)) return 'disabled';
  return declared;
}

/**
 * Steering instructions handed to a steerable TTS model.
 *
 * Note what this does NOT do: it never describes the original speaker's gender,
 * age or identity. It only asks for a delivery style suited to dubbing.
 */
export function buildSpeechInstructions(options: {
  language: string;
  experimental: boolean;
}): string {
  const base = [
    'Speak as a dubbing voice actor for a video.',
    'Natural conversational pace, clear articulation, neutral studio delivery.',
    'Do not add commentary, sound effects, or read punctuation aloud.',
  ];
  if (options.experimental) {
    base.push('Prioritise clear pronunciation over expressiveness.');
  }
  return base.join(' ');
}
