import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  OPENAI_VOICE_PRESETS,
  getLanguage,
  type TranscriptSegment,
  type VoicePresetInfo,
} from '@filmo/shared';
import { AUDIO } from '@filmo/shared';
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
 * Offline adapters for CI, local development and the demo mode.
 *
 * THREE non-negotiable properties:
 *
 *  1. **Deterministic.** Output is derived from a hash of the input, so a test
 *     asserting on a transcript is stable, and a re-run produces byte-identical
 *     audio.
 *  2. **No network.** CI never spends a cent of OpenAI credit.
 *  3. **Never disguised as real.** Every transcript line is prefixed with
 *     `[DEMO]`, and the bundle reports `mode: 'mock'`, which the API stores on
 *     the project as `demoMode: true` and the UI renders as an explicit banner.
 *     A fake result must never be presentable as a real AI result.
 */

export const DEMO_PREFIX = '[DEMO]';

function seedFrom(input: string): number {
  const hash = createHash('sha256').update(input).digest();
  return hash.readUInt32BE(0);
}

/** Deterministic PRNG so the same input always yields the same fixture. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_LINES = [
  'Salom, bu Filmo AI demo rejimi.',
  'Bu matn haqiqiy transkripsiya emas.',
  'Pipeline to end-to-end ishlayotganini tekshirish uchun ishlatiladi.',
  'Haqiqiy natija uchun PROVIDER_MODE=openai qiling.',
  'Har bir spiker alohida ovoz oladi.',
  'Vaqt belgilari originalga mos ravishda joylashtiriladi.',
];

export class MockTranscriptionProvider implements TranscriptionProvider {
  readonly name = 'mock';
  /** Number of distinct speakers the mock diarizer invents. */
  private readonly speakerCount: number;
  private readonly durationMs: number;

  constructor(options: { speakerCount?: number; durationMs?: number } = {}) {
    this.speakerCount = options.speakerCount ?? 2;
    this.durationMs = options.durationMs ?? 12_000;
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResult> {
    return this.build(request, 1, 'transcription');
  }

  async transcribeWithSpeakers(request: TranscriptionRequest): Promise<TranscriptionResult> {
    return this.build(request, this.speakerCount, 'diarization');
  }

  private async build(
    request: TranscriptionRequest,
    speakerCount: number,
    operation: 'transcription' | 'diarization',
  ): Promise<TranscriptionResult> {
    const startedAt = Date.now();
    const random = mulberry32(seedFrom(request.audioPath));
    const offsetMs = request.offsetMs ?? 0;

    const segmentCount = 4 + Math.floor(random() * 3);
    const slotMs = Math.floor(this.durationMs / segmentCount);
    const segments: TranscriptSegment[] = [];

    for (let i = 0; i < segmentCount; i += 1) {
      const startMs = offsetMs + i * slotMs;
      const endMs = startMs + Math.max(800, slotMs - 200);
      const line = DEMO_LINES[i % DEMO_LINES.length] ?? DEMO_LINES[0]!;
      segments.push({
        id: `mock-${i}`,
        speakerId: `SPEAKER_${String(i % speakerCount).padStart(2, '0')}`,
        startMs,
        endMs,
        sourceText: `${DEMO_PREFIX} ${line}`,
        confidence: 0.5,
      });
    }

    return {
      language: request.language ?? 'uz',
      segments,
      usage: {
        provider: this.name,
        model: 'mock-transcribe',
        operation,
        audioSeconds: this.durationMs / 1000,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

export class MockTranslationProvider implements TranslationProvider {
  readonly name = 'mock';

  async translate(request: TranslationRequest): Promise<TranslationResponse> {
    const startedAt = Date.now();
    const targetName = getLanguage(request.targetLanguage)?.englishName ?? request.targetLanguage;

    return {
      translations: request.segments.map((segment) => ({
        id: segment.id,
        // Deliberately obvious: nobody can mistake this for a real translation.
        translatedText: `${DEMO_PREFIX} (${targetName}) ${segment.sourceText
          .replace(`${DEMO_PREFIX} `, '')
          .slice(0, Math.max(20, segment.charBudget))}`,
      })),
      usage: {
        provider: this.name,
        model: 'mock-translate',
        operation: 'translation',
        inputTokens: request.segments.reduce((sum, s) => sum + s.sourceText.length, 0),
        outputTokens: 0,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

export class MockSpeechProvider implements SpeechProvider {
  readonly name = 'mock';

  listVoices(): readonly VoicePresetInfo[] {
    return OPENAI_VOICE_PRESETS;
  }

  supportsLanguage(): boolean {
    return true;
  }

  /**
   * Emits a real, playable WAV — a quiet tone whose pitch is derived from the
   * voice id, so different speakers are audibly distinguishable in a smoke
   * test. Duration scales with text length, mirroring real TTS behaviour
   * closely enough for the alignment stage to be exercised properly.
   */
  async synthesize(request: SpeechRequest): Promise<SpeechResult> {
    const startedAt = Date.now();
    const durationMs = Math.min(20_000, Math.max(600, request.text.length * 55));
    const frequency = 180 + (seedFrom(request.voice) % 140);
    const buffer = renderToneWav(durationMs, frequency);

    await writeFile(request.outputPath, buffer);

    return {
      path: request.outputPath,
      sizeBytes: buffer.byteLength,
      usage: {
        provider: this.name,
        model: 'mock-tts',
        operation: 'tts',
        characters: request.text.length,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

/** Minimal 16-bit PCM mono WAV writer — no dependency, fully deterministic. */
export function renderToneWav(durationMs: number, frequency: number, amplitude = 0.12): Buffer {
  const sampleRate = AUDIO.sampleRate;
  const sampleCount = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const dataBytes = sampleCount * 2;

  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);

  // 20 ms fade in/out so concatenated segments do not click.
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.02), Math.floor(sampleCount / 2));

  for (let i = 0; i < sampleCount; i += 1) {
    let gain = amplitude;
    if (i < fadeSamples) gain *= i / fadeSamples;
    else if (i > sampleCount - fadeSamples) gain *= (sampleCount - i) / fadeSamples;

    const value = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * gain;
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(value * 32767))), 44 + i * 2);
  }

  return buffer;
}
