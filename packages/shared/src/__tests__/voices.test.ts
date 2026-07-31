import { describe, expect, it } from 'vitest';
import { OPENAI_VOICE_PRESETS, assignVoices, buildSpeakerProfiles, speakerColorIndex } from '../voices.js';

describe('assignVoices', () => {
  it('gives every speaker a distinct voice', () => {
    const assignment = assignVoices(['SPEAKER_00', 'SPEAKER_01', 'SPEAKER_02']);
    const voices = Object.values(assignment);
    expect(new Set(voices).size).toBe(3);
  });

  it('is deterministic across runs so a regenerate keeps the same casting', () => {
    const a = assignVoices(['SPEAKER_01', 'SPEAKER_00']);
    const b = assignVoices(['SPEAKER_00', 'SPEAKER_01']);
    expect(a).toEqual(b);
  });

  it('treats a timbre hint as a preference, not a requirement', () => {
    const assignment = assignVoices(['SPEAKER_00'], { SPEAKER_00: { timbre: 'masculine' } });
    const preset = OPENAI_VOICE_PRESETS.find((v) => v.id === assignment.SPEAKER_00);
    expect(preset?.timbre).toBe('masculine');
  });

  it('still assigns something when the pool runs out', () => {
    const many = Array.from({ length: OPENAI_VOICE_PRESETS.length + 3 }, (_, i) => `SPEAKER_${i}`);
    const assignment = assignVoices(many);
    expect(Object.keys(assignment)).toHaveLength(many.length);
    expect(Object.values(assignment).every((v) => typeof v === 'string')).toBe(true);
  });
});

describe('speakerColorIndex', () => {
  it('is stable for the same id', () => {
    expect(speakerColorIndex('SPEAKER_00')).toBe(speakerColorIndex('SPEAKER_00'));
  });

  it('stays inside the palette', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(speakerColorIndex(`SPEAKER_${i}`, 6)).toBeLessThan(6);
    }
  });
});

describe('buildSpeakerProfiles', () => {
  it('aggregates speaking time and segment counts per speaker', () => {
    const profiles = buildSpeakerProfiles(
      [
        { speakerId: 'SPEAKER_00', startMs: 0, endMs: 1000 },
        { speakerId: 'SPEAKER_00', startMs: 2000, endMs: 2500 },
        { speakerId: 'SPEAKER_01', startMs: 3000, endMs: 5000 },
      ],
      { SPEAKER_00: 'openai:marin', SPEAKER_01: 'openai:cedar' },
    );

    expect(profiles).toHaveLength(2);
    expect(profiles[0]).toMatchObject({
      id: 'SPEAKER_00',
      voiceId: 'openai:marin',
      totalSpeakingMs: 1500,
      segmentCount: 2,
    });
    expect(profiles[1]?.totalSpeakingMs).toBe(2000);
  });

  it('falls back to the default voice when a speaker is unmapped', () => {
    const profiles = buildSpeakerProfiles([{ speakerId: 'SPEAKER_09', startMs: 0, endMs: 10 }], {});
    expect(profiles[0]?.voiceId).toBe('openai:marin');
  });
});
