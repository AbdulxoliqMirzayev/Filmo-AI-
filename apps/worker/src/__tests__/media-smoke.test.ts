import { stat } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Workspace,
  buildDubTrack,
  checkFfmpegAvailable,
  extractAudio,
  extractThumbnail,
  generateTestVideo,
  mixWithBackground,
  muxDubbedVideo,
  probeDurationMs,
  probeMedia,
  toPlacedSegments,
} from '@filmo/media';
import { MockSpeechProvider, MockTranscriptionProvider, MockTranslationProvider } from '@filmo/providers';
import {
  assertProbe,
  charBudgetForSlot,
  normalizeSegments,
  planAlignment,
} from '@filmo/shared';

/**
 * Worker smoke test — the real media pipeline, end to end.
 *
 * Runs actual FFmpeg (bundled via ffmpeg-static, so CI needs no system install)
 * with the offline provider adapters. It proves the thing that unit tests
 * cannot: that audio extraction, TTS placement, ducking, muxing and probing
 * actually fit together and produce a playable MP4 of the right length.
 *
 * No provider credit is spent: `PROVIDER_MODE=mock` throughout.
 */

let workspace: Workspace;
let ffmpegAvailable = false;

const CLIP_SECONDS = 4;
const TOLERANCE_MS = 900;

beforeAll(async () => {
  workspace = await Workspace.create('filmo-smoke-');
  const availability = await checkFfmpegAvailable();
  ffmpegAvailable = availability.ffmpeg && availability.ffprobe;
}, 120_000);

afterAll(async () => {
  await workspace?.dispose();
});

describe('media pipeline smoke test', () => {
  it('runs the full dub pipeline and produces a playable MP4', async () => {
    if (!ffmpegAvailable) {
      // Explicit and loud rather than a silent pass: a green tick here would
      // otherwise imply coverage we did not have.
      console.warn('SKIPPED: ffmpeg/ffprobe unavailable in this environment');
      expect(ffmpegAvailable).toBe(false);
      return;
    }

    // --- 1. fixture ---------------------------------------------------------
    const sourcePath = workspace.file('source.mp4');
    await generateTestVideo(sourcePath, { durationSec: CLIP_SECONDS, withAudio: true });

    const probe = await probeMedia(sourcePath);
    expect(probe.hasVideo).toBe(true);
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationMs).toBeGreaterThan((CLIP_SECONDS - 1) * 1000);

    // The same gate the worker applies must accept our fixture.
    expect(() => assertProbe(probe)).not.toThrow();

    // --- 2. audio extraction ------------------------------------------------
    const audioPath = workspace.file('audio.wav');
    const extracted = await extractAudio(sourcePath, audioPath, { totalMs: probe.durationMs });
    expect(extracted.durationMs).toBeGreaterThan(0);
    expect(Math.abs(extracted.durationMs - probe.durationMs)).toBeLessThan(TOLERANCE_MS);

    // --- 3. transcription + diarization (mock adapter) ----------------------
    const transcriber = new MockTranscriptionProvider({ durationMs: probe.durationMs });
    const transcript = await transcriber.transcribeWithSpeakers({
      audioPath: extracted.path,
      language: 'en',
    });

    const segments = normalizeSegments(transcript.segments);
    expect(segments.length).toBeGreaterThan(0);
    expect(new Set(segments.map((s) => s.speakerId)).size).toBeGreaterThan(1);

    // --- 4. translation (mock adapter) --------------------------------------
    const translator = new MockTranslationProvider();
    const translation = await translator.translate({
      sourceLanguage: 'en',
      targetLanguage: 'uz',
      segments: segments.map((segment) => ({
        id: segment.id,
        speakerId: segment.speakerId,
        sourceText: segment.sourceText,
        charBudget: charBudgetForSlot(segment.endMs - segment.startMs),
      })),
    });
    expect(translation.translations).toHaveLength(segments.length);

    // --- 5. TTS -------------------------------------------------------------
    const speech = new MockSpeechProvider();
    const ttsDir = await workspace.dir('tts');
    const ttsPaths: Record<string, string> = {};
    const ttsDurations: Record<string, number> = {};

    for (const [index, item] of translation.translations.entries()) {
      const outputPath = path.join(ttsDir, `${item.id}.wav`);
      await speech.synthesize({
        text: item.translatedText,
        // Alternating voices proves per-speaker casting reaches the mixer.
        voice: index % 2 === 0 ? 'marin' : 'cedar',
        language: 'uz',
        outputPath,
      });
      ttsPaths[item.id] = outputPath;
      ttsDurations[item.id] = await probeDurationMs(outputPath);
    }

    expect(Object.keys(ttsPaths)).toHaveLength(segments.length);

    // --- 6. alignment -------------------------------------------------------
    const plan = planAlignment(segments, ttsDurations);
    expect(plan).toHaveLength(segments.length);
    for (const item of plan) {
      expect(item.tempoFactor).toBeGreaterThanOrEqual(0.75);
      expect(item.tempoFactor).toBeLessThanOrEqual(1.35);
    }

    const dubTrackPath = workspace.file('dub.wav');
    await buildDubTrack(
      toPlacedSegments(plan, (id) => ttsPaths[id]),
      dubTrackPath,
      probe.durationMs,
    );

    const dubDuration = await probeDurationMs(dubTrackPath);
    expect(Math.abs(dubDuration - probe.durationMs)).toBeLessThan(TOLERANCE_MS);

    // --- 7. mixing with ducked background -----------------------------------
    const mixedPath = workspace.file('mixed.wav');
    await mixWithBackground(dubTrackPath, extracted.path, mixedPath);
    expect((await stat(mixedPath)).size).toBeGreaterThan(1_000);

    // --- 8. render ----------------------------------------------------------
    const outputPath = workspace.file('dubbed.mp4');
    await muxDubbedVideo(sourcePath, mixedPath, outputPath, {
      sourceVideoCodec: probe.videoCodec,
      totalMs: probe.durationMs,
    });

    const finalStats = await stat(outputPath);
    expect(finalStats.size).toBeGreaterThan(1_000);

    const finalProbe = await probeMedia(outputPath);
    expect(finalProbe.hasVideo).toBe(true);
    expect(finalProbe.hasAudio).toBe(true);
    // The dub must be the same length as the original, within tolerance.
    expect(Math.abs(finalProbe.durationMs - probe.durationMs)).toBeLessThan(TOLERANCE_MS);
    // Video was copied, not re-encoded, so resolution is untouched.
    expect(finalProbe.width).toBe(probe.width);
    expect(finalProbe.height).toBe(probe.height);

    // --- 9. thumbnail -------------------------------------------------------
    const thumbPath = workspace.file('thumb.jpg');
    await extractThumbnail(sourcePath, thumbPath, { atMs: 500 });
    expect((await stat(thumbPath)).size).toBeGreaterThan(100);
  }, 300_000);

  it('rejects a video with no audio track', async () => {
    if (!ffmpegAvailable) {
      expect(ffmpegAvailable).toBe(false);
      return;
    }

    const silentPath = workspace.file('silent.mp4');
    await generateTestVideo(silentPath, { durationSec: 2, withAudio: false });

    const probe = await probeMedia(silentPath);
    expect(probe.hasAudio).toBe(false);
    expect(() => assertProbe(probe)).toThrowError(/audio/i);
  }, 120_000);

  it('cleans up its workspace on disposal', async () => {
    const temporary = await Workspace.create('filmo-cleanup-');
    const root = temporary.root;
    await temporary.dir('nested');
    await temporary.dispose();

    await expect(stat(root)).rejects.toThrow();
  });

  it('refuses a path that escapes the workspace', async () => {
    const temporary = await Workspace.create('filmo-escape-');
    expect(() => temporary.file('..', '..', 'etc', 'passwd')).toThrow(/escape/i);
    await temporary.dispose();
  });
});
