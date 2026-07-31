import type { CapabilityStatus, UiLocale } from './languages.js';
import type { ErrorCode } from './errors.js';
import type { JobStatus, PipelineStage } from './stages.js';

/** One utterance by one speaker, normalised across every provider. */
export type TranscriptSegment = {
  id: string;
  speakerId: string;
  startMs: number;
  endMs: number;
  sourceText: string;
  translatedText?: string;
  confidence?: number;
};

/** Timing/authoring metadata attached to a segment once TTS has run. */
export type RenderedSegment = TranscriptSegment & {
  /** Duration of the synthesised audio before any tempo correction. */
  ttsDurationMs: number;
  /** Tempo factor actually applied (1 = untouched). Clamped to a safe range. */
  tempoFactor: number;
  /** True when the synthesised line still could not be squeezed into its slot. */
  overflow: boolean;
};

export type SpeakerProfile = {
  /** Provider-agnostic label, e.g. `SPEAKER_00`. */
  id: string;
  label: string;
  /** Voice preset bound to this speaker for the whole project. */
  voiceId: string;
  /** UI colour token index, so web and exports agree. */
  colorIndex: number;
  totalSpeakingMs: number;
  segmentCount: number;
};

export type VoiceGender = 'neutral' | 'feminine' | 'masculine';

export type VoicePresetInfo = {
  id: string;
  provider: string;
  /** Provider voice identifier, e.g. `marin`. */
  providerVoiceId: string;
  displayName: string;
  /**
   * A *soft* timbre hint only. We never claim to detect a speaker's gender,
   * age or identity — this exists so auto-assignment produces variety and so
   * users have a vocabulary when browsing voices.
   */
  timbre: VoiceGender;
  description: string;
  previewUrl?: string;
};

export type MediaProbe = {
  durationMs: number;
  container: string;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
  sizeBytes: number;
  bitrate: number | null;
};

export type ProjectSummary = {
  id: string;
  title: string;
  sourceLanguage: string | null;
  detectedLanguage: string | null;
  targetLanguage: string;
  durationMs: number | null;
  status: JobStatus;
  progress: number;
  capabilityStatus: CapabilityStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  thumbnailUrl?: string | null;
  source: ProjectSource;
};

export type ProjectSource = 'web' | 'telegram' | 'api';

export type ProjectDetail = ProjectSummary & {
  originalUrl: string | null;
  dubbedUrl: string | null;
  speakers: SpeakerProfile[];
  segments: TranscriptSegment[];
  job: JobView | null;
  media: {
    sizeBytes: number | null;
    container: string | null;
    width: number | null;
    height: number | null;
    hasAudio: boolean | null;
  };
  /** Warnings such as `tts:uz` — rendered as honest capability notices. */
  capabilityWarnings: string[];
  /** True when the result was produced by the offline demo adapters. */
  demoMode: boolean;
};

export type JobView = {
  id: string;
  projectId: string;
  status: JobStatus;
  stage: PipelineStage | null;
  progress: number;
  attempt: number;
  maxAttempts: number;
  errorCode: ErrorCode | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  events: JobEventView[];
};

export type JobEventView = {
  id: string;
  stage: PipelineStage | null;
  status: JobStatus;
  progress: number;
  /** i18n key under `stages.<STAGE>.message`; clients localise it themselves. */
  messageKey: string;
  errorCode: ErrorCode | null;
  createdAt: string;
  durationMs: number | null;
};

export type PresignedUpload = {
  uploadUrl: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
  storageKey: string;
  expiresAt: string;
  maxBytes: number;
};

export type Paginated<T> = {
  items: T[];
  nextCursor: string | null;
  total?: number;
};

export type LocalizedText = Record<UiLocale, string>;

/** Consent captured before any job is allowed to start. */
export type ConsentPayload = {
  /** User confirms they hold the rights to the uploaded content. */
  contentRights: boolean;
  /** User acknowledges the output uses AI-generated synthetic voices. */
  aiDisclosure: boolean;
};
