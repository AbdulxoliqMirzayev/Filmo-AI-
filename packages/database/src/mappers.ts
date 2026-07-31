import type {
  CapabilityStatus,
  JobStatus,
  PipelineStage,
  ProjectSource,
  SpeakerProfile,
  TranscriptSegment,
} from '@filmo/shared';
import { isPipelineStage } from '@filmo/shared';

/**
 * Translation layer between Prisma enums (SCREAMING_SNAKE in Postgres) and the
 * shared TypeScript domain types the API/worker/bot/web all speak.
 *
 * Keeping this in one file means a schema rename produces exactly one compile
 * error site instead of dozens.
 */

const SOURCE_TO_DOMAIN: Record<string, ProjectSource> = {
  WEB: 'web',
  TELEGRAM: 'telegram',
  API: 'api',
};

const SOURCE_TO_DB: Record<ProjectSource, 'WEB' | 'TELEGRAM' | 'API'> = {
  web: 'WEB',
  telegram: 'TELEGRAM',
  api: 'API',
};

export function toProjectSource(value: string): ProjectSource {
  return SOURCE_TO_DOMAIN[value] ?? 'web';
}

export function toDbProjectSource(value: ProjectSource): 'WEB' | 'TELEGRAM' | 'API' {
  return SOURCE_TO_DB[value] ?? 'WEB';
}

const CAPABILITY_TO_DOMAIN: Record<string, CapabilityStatus> = {
  SUPPORTED: 'supported',
  EXPERIMENTAL: 'experimental',
  DISABLED: 'disabled',
};

const CAPABILITY_TO_DB: Record<CapabilityStatus, 'SUPPORTED' | 'EXPERIMENTAL' | 'DISABLED'> = {
  supported: 'SUPPORTED',
  experimental: 'EXPERIMENTAL',
  disabled: 'DISABLED',
};

export function toCapabilityStatus(value: string): CapabilityStatus {
  return CAPABILITY_TO_DOMAIN[value] ?? 'supported';
}

export function toDbCapabilityStatus(
  value: CapabilityStatus,
): 'SUPPORTED' | 'EXPERIMENTAL' | 'DISABLED' {
  return CAPABILITY_TO_DB[value] ?? 'SUPPORTED';
}

/** Prisma's JobStatus enum values are identical to the shared union members. */
export function toJobStatus(value: string): JobStatus {
  return value as JobStatus;
}

export function toStage(value: string): PipelineStage | null {
  return isPipelineStage(value) ? value : null;
}

export type SegmentRow = {
  id: string;
  index: number;
  speakerKey: string;
  startMs: number;
  endMs: number;
  sourceText: string;
  confidence: number | null;
  translation?: { translatedText: string } | null;
};

export function toTranscriptSegment(row: SegmentRow): TranscriptSegment {
  return {
    id: row.id,
    speakerId: row.speakerKey,
    startMs: row.startMs,
    endMs: row.endMs,
    sourceText: row.sourceText,
    ...(row.translation?.translatedText !== undefined
      ? { translatedText: row.translation.translatedText }
      : {}),
    ...(row.confidence !== null ? { confidence: row.confidence } : {}),
  };
}

export type SpeakerRow = {
  speakerKey: string;
  label: string;
  voiceId: string;
  colorIndex: number;
  totalSpeakingMs: number;
  segmentCount: number;
};

export function toSpeakerProfile(row: SpeakerRow): SpeakerProfile {
  return {
    id: row.speakerKey,
    label: row.label,
    voiceId: row.voiceId,
    colorIndex: row.colorIndex,
    totalSpeakingMs: row.totalSpeakingMs,
    segmentCount: row.segmentCount,
  };
}

/** BigInt columns cannot be JSON-serialised; normalise at the boundary. */
export function bigIntToNumber(value: bigint | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}
