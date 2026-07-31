import type { SpeakerProfile, VoicePresetInfo } from './types.js';

/**
 * Built-in OpenAI voice catalogue.
 *
 * IMPORTANT — what `timbre` is and is not:
 *   It is a rough perceptual label so the picker can offer variety and so
 *   auto-assignment does not hand three speakers the same voice. It is NOT a
 *   claim about anybody's gender, age or identity, and it is never derived from
 *   biometric analysis of the uploaded video.
 */
export const OPENAI_VOICE_PRESETS: readonly VoicePresetInfo[] = [
  {
    id: 'openai:marin',
    provider: 'openai',
    providerVoiceId: 'marin',
    displayName: 'Marin',
    timbre: 'feminine',
    description: 'voices.marin',
  },
  {
    id: 'openai:cedar',
    provider: 'openai',
    providerVoiceId: 'cedar',
    displayName: 'Cedar',
    timbre: 'masculine',
    description: 'voices.cedar',
  },
  {
    id: 'openai:alloy',
    provider: 'openai',
    providerVoiceId: 'alloy',
    displayName: 'Alloy',
    timbre: 'neutral',
    description: 'voices.alloy',
  },
  {
    id: 'openai:ash',
    provider: 'openai',
    providerVoiceId: 'ash',
    displayName: 'Ash',
    timbre: 'masculine',
    description: 'voices.ash',
  },
  {
    id: 'openai:ballad',
    provider: 'openai',
    providerVoiceId: 'ballad',
    displayName: 'Ballad',
    timbre: 'masculine',
    description: 'voices.ballad',
  },
  {
    id: 'openai:coral',
    provider: 'openai',
    providerVoiceId: 'coral',
    displayName: 'Coral',
    timbre: 'feminine',
    description: 'voices.coral',
  },
  {
    id: 'openai:echo',
    provider: 'openai',
    providerVoiceId: 'echo',
    displayName: 'Echo',
    timbre: 'masculine',
    description: 'voices.echo',
  },
  {
    id: 'openai:fable',
    provider: 'openai',
    providerVoiceId: 'fable',
    displayName: 'Fable',
    timbre: 'neutral',
    description: 'voices.fable',
  },
  {
    id: 'openai:nova',
    provider: 'openai',
    providerVoiceId: 'nova',
    displayName: 'Nova',
    timbre: 'feminine',
    description: 'voices.nova',
  },
  {
    id: 'openai:onyx',
    provider: 'openai',
    providerVoiceId: 'onyx',
    displayName: 'Onyx',
    timbre: 'masculine',
    description: 'voices.onyx',
  },
  {
    id: 'openai:sage',
    provider: 'openai',
    providerVoiceId: 'sage',
    displayName: 'Sage',
    timbre: 'feminine',
    description: 'voices.sage',
  },
  {
    id: 'openai:shimmer',
    provider: 'openai',
    providerVoiceId: 'shimmer',
    displayName: 'Shimmer',
    timbre: 'feminine',
    description: 'voices.shimmer',
  },
  {
    id: 'openai:verse',
    provider: 'openai',
    providerVoiceId: 'verse',
    displayName: 'Verse',
    timbre: 'neutral',
    description: 'voices.verse',
  },
] as const;

export const DEFAULT_VOICE_ID = 'openai:marin';

const BY_ID = new Map(OPENAI_VOICE_PRESETS.map((v) => [v.id, v]));

export function getVoicePreset(id: string): VoicePresetInfo | undefined {
  return BY_ID.get(id);
}

export function isKnownVoiceId(id: string): boolean {
  return BY_ID.has(id);
}

/**
 * Deterministic rotation so a re-run assigns the same voices, and so two
 * speakers never collide until we run out of presets.
 *
 * `hints` may carry a *soft* timbre suggestion derived from audio statistics
 * (e.g. median pitch). It only biases the ordering — the user always has the
 * final say in the wizard.
 */
export function assignVoices(
  speakerIds: string[],
  hints: Record<string, { timbre?: VoicePresetInfo['timbre'] }> = {},
  pool: readonly VoicePresetInfo[] = OPENAI_VOICE_PRESETS,
): Record<string, string> {
  const assignment: Record<string, string> = {};
  const used = new Set<string>();

  const take = (predicate: (v: VoicePresetInfo) => boolean): VoicePresetInfo | undefined =>
    pool.find((v) => !used.has(v.id) && predicate(v));

  for (const speakerId of [...speakerIds].sort()) {
    const wanted = hints[speakerId]?.timbre;
    const preset =
      (wanted ? take((v) => v.timbre === wanted) : undefined) ??
      take(() => true) ??
      pool[used.size % pool.length];

    const chosen = preset ?? pool[0];
    if (!chosen) throw new Error('voice pool is empty');
    assignment[speakerId] = chosen.id;
    used.add(chosen.id);
  }

  return assignment;
}

/** Stable palette index so web, transcript export and Telegram agree on colours. */
export function speakerColorIndex(speakerId: string, paletteSize = 6): number {
  let hash = 0;
  for (let i = 0; i < speakerId.length; i += 1) {
    hash = (hash * 31 + speakerId.charCodeAt(i)) >>> 0;
  }
  return hash % paletteSize;
}

export function buildSpeakerProfiles(
  segments: { speakerId: string; startMs: number; endMs: number }[],
  voiceAssignment: Record<string, string>,
): SpeakerProfile[] {
  const byId = new Map<string, { totalSpeakingMs: number; segmentCount: number }>();

  for (const segment of segments) {
    const entry = byId.get(segment.speakerId) ?? { totalSpeakingMs: 0, segmentCount: 0 };
    entry.totalSpeakingMs += Math.max(0, segment.endMs - segment.startMs);
    entry.segmentCount += 1;
    byId.set(segment.speakerId, entry);
  }

  return [...byId.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([id, stats]) => ({
      id,
      label: id,
      voiceId: voiceAssignment[id] ?? DEFAULT_VOICE_ID,
      colorIndex: speakerColorIndex(id),
      totalSpeakingMs: stats.totalSpeakingMs,
      segmentCount: stats.segmentCount,
    }));
}
