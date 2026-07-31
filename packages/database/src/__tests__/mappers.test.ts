import { describe, expect, it } from 'vitest';
import {
  bigIntToNumber,
  toCapabilityStatus,
  toDbCapabilityStatus,
  toDbProjectSource,
  toProjectSource,
  toSpeakerProfile,
  toStage,
  toTranscriptSegment,
} from '../mappers.js';

describe('enum mapping', () => {
  it('round-trips project source', () => {
    for (const value of ['web', 'telegram', 'api'] as const) {
      expect(toProjectSource(toDbProjectSource(value))).toBe(value);
    }
  });

  it('round-trips capability status', () => {
    for (const value of ['supported', 'experimental', 'disabled'] as const) {
      expect(toCapabilityStatus(toDbCapabilityStatus(value))).toBe(value);
    }
  });

  it('falls back safely on unknown values instead of throwing', () => {
    expect(toProjectSource('SOMETHING_NEW')).toBe('web');
    expect(toCapabilityStatus('SOMETHING_NEW')).toBe('supported');
  });

  it('recognises pipeline stages and rejects terminal statuses', () => {
    expect(toStage('TRANSCRIBING')).toBe('TRANSCRIBING');
    expect(toStage('FAILED')).toBeNull();
    expect(toStage('nonsense')).toBeNull();
  });
});

describe('row mapping', () => {
  it('maps a segment row with a translation', () => {
    expect(
      toTranscriptSegment({
        id: 'seg1',
        index: 0,
        speakerKey: 'SPEAKER_00',
        startMs: 0,
        endMs: 1200,
        sourceText: 'Hello',
        confidence: 0.9,
        translation: { translatedText: 'Salom' },
      }),
    ).toEqual({
      id: 'seg1',
      speakerId: 'SPEAKER_00',
      startMs: 0,
      endMs: 1200,
      sourceText: 'Hello',
      translatedText: 'Salom',
      confidence: 0.9,
    });
  });

  it('omits optional fields rather than emitting nulls', () => {
    const segment = toTranscriptSegment({
      id: 'seg2',
      index: 1,
      speakerKey: 'SPEAKER_01',
      startMs: 10,
      endMs: 20,
      sourceText: 'x',
      confidence: null,
      translation: null,
    });
    expect(segment).not.toHaveProperty('translatedText');
    expect(segment).not.toHaveProperty('confidence');
  });

  it('maps a speaker row', () => {
    expect(
      toSpeakerProfile({
        speakerKey: 'SPEAKER_00',
        label: 'Speaker 1',
        voiceId: 'openai:marin',
        colorIndex: 2,
        totalSpeakingMs: 4000,
        segmentCount: 5,
      }),
    ).toEqual({
      id: 'SPEAKER_00',
      label: 'Speaker 1',
      voiceId: 'openai:marin',
      colorIndex: 2,
      totalSpeakingMs: 4000,
      segmentCount: 5,
    });
  });
});

describe('bigIntToNumber', () => {
  it('converts BigInt columns for JSON serialisation', () => {
    expect(bigIntToNumber(12345n)).toBe(12345);
    expect(bigIntToNumber(null)).toBeNull();
    expect(bigIntToNumber(undefined)).toBeNull();
  });
});
