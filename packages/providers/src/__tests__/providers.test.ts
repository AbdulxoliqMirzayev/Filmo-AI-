import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { envSchema } from '@filmo/config';
import {
  DEMO_PREFIX,
  MockSpeechProvider,
  MockTranscriptionProvider,
  MockTranslationProvider,
  buildSpeechInstructions,
  createProviders,
  renderToneWav,
  resolveTtsCapability,
} from '../index.js';

let workDir: string;

beforeAll(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), 'filmo-providers-'));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('provider factory', () => {
  it('returns mock adapters by default so CI never spends provider credit', () => {
    const bundle = createProviders(envSchema.parse({}));
    expect(bundle.mode).toBe('mock');
    expect(bundle.transcription.name).toBe('mock');
  });

  it('returns OpenAI adapters when explicitly configured', () => {
    const bundle = createProviders(
      envSchema.parse({ PROVIDER_MODE: 'openai', OPENAI_API_KEY: 'sk-test' }),
    );
    expect(bundle.mode).toBe('openai');
    expect(bundle.speech.name).toBe('openai');
  });
});

describe('mock transcription', () => {
  it('is deterministic for the same input', async () => {
    const provider = new MockTranscriptionProvider();
    const a = await provider.transcribeWithSpeakers({ audioPath: '/tmp/a.wav', language: 'en' });
    const b = await provider.transcribeWithSpeakers({ audioPath: '/tmp/a.wav', language: 'en' });
    expect(a.segments).toEqual(b.segments);
  });

  it('labels every line as demo output so it can never pass as real', async () => {
    const provider = new MockTranscriptionProvider();
    const result = await provider.transcribeWithSpeakers({ audioPath: '/tmp/x.wav', language: 'uz' });
    expect(result.segments.length).toBeGreaterThan(0);
    for (const segment of result.segments) {
      expect(segment.sourceText.startsWith(DEMO_PREFIX)).toBe(true);
    }
  });

  it('produces multiple speakers when diarizing and one when not', async () => {
    const provider = new MockTranscriptionProvider({ speakerCount: 2 });
    const diarized = await provider.transcribeWithSpeakers({ audioPath: '/tmp/d.wav', language: 'en' });
    const plain = await provider.transcribe({ audioPath: '/tmp/d.wav', language: 'en' });

    expect(new Set(diarized.segments.map((s) => s.speakerId)).size).toBe(2);
    expect(new Set(plain.segments.map((s) => s.speakerId)).size).toBe(1);
  });

  it('applies the chunk offset to timestamps', async () => {
    const provider = new MockTranscriptionProvider();
    const result = await provider.transcribe({
      audioPath: '/tmp/o.wav',
      language: 'en',
      offsetMs: 30_000,
    });
    expect(result.segments[0]?.startMs).toBeGreaterThanOrEqual(30_000);
  });
});

describe('mock translation', () => {
  it('echoes every id back', async () => {
    const provider = new MockTranslationProvider();
    const result = await provider.translate({
      sourceLanguage: 'en',
      targetLanguage: 'uz',
      segments: [
        { id: 'a', speakerId: 'SPEAKER_00', sourceText: 'Hello there', charBudget: 30 },
        { id: 'b', speakerId: 'SPEAKER_01', sourceText: 'General Kenobi', charBudget: 30 },
      ],
    });
    expect(result.translations.map((t) => t.id)).toEqual(['a', 'b']);
    expect(result.translations[0]?.translatedText).toContain(DEMO_PREFIX);
  });
});

describe('mock speech', () => {
  it('writes a playable WAV whose duration scales with text length', async () => {
    const provider = new MockSpeechProvider();
    const shortPath = path.join(workDir, 'short.wav');
    const longPath = path.join(workDir, 'long.wav');

    const short = await provider.synthesize({
      text: 'Salom',
      voice: 'marin',
      language: 'uz',
      outputPath: shortPath,
    });
    const long = await provider.synthesize({
      text: 'Salom '.repeat(40),
      voice: 'marin',
      language: 'uz',
      outputPath: longPath,
    });

    expect(long.sizeBytes).toBeGreaterThan(short.sizeBytes);

    const header = await readFile(shortPath);
    expect(header.subarray(0, 4).toString()).toBe('RIFF');
    expect(header.subarray(8, 12).toString()).toBe('WAVE');
  });

  it('gives different voices different pitch so speakers are distinguishable', async () => {
    const provider = new MockSpeechProvider();
    const a = path.join(workDir, 'voice-a.wav');
    const b = path.join(workDir, 'voice-b.wav');
    await provider.synthesize({ text: 'test', voice: 'marin', language: 'en', outputPath: a });
    await provider.synthesize({ text: 'test', voice: 'cedar', language: 'en', outputPath: b });

    const [bufA, bufB] = await Promise.all([readFile(a), readFile(b)]);
    expect(bufA.equals(bufB)).toBe(false);
  });
});

describe('renderToneWav', () => {
  it('emits a valid 44-byte header plus PCM data', () => {
    const wav = renderToneWav(1000, 440);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt16LE(34)).toBe(16); // bit depth
    expect(wav.byteLength).toBe(44 + wav.readUInt32LE(40));
  });
});

describe('capability resolution', () => {
  const bundle = createProviders(envSchema.parse({}));

  it('keeps Uzbek experimental rather than silently promoting it', () => {
    expect(resolveTtsCapability('uz', bundle)).toBe('experimental');
  });

  it('reports supported languages as supported', () => {
    expect(resolveTtsCapability('en', bundle)).toBe('supported');
  });

  it('reports disabled languages as disabled', () => {
    expect(resolveTtsCapability('tk', bundle)).toBe('disabled');
  });
});

describe('speech instructions', () => {
  it('never describes the speaker, only the delivery', () => {
    const instructions = buildSpeechInstructions({ language: 'uz', experimental: true });
    expect(instructions.toLowerCase()).not.toMatch(/gender|male|female|age|young|old/);
    expect(instructions).toContain('dubbing voice actor');
  });
});
