import { describe, expect, it } from 'vitest';
import {
  createProjectRequestSchema,
  listProjectsQuerySchema,
  translationResultSchema,
  updateTranscriptRequestSchema,
} from '../schemas.js';

const validProject = {
  storageKey: 'uploads/abc/original.mp4',
  originalFilename: 'clip.mp4',
  sizeBytes: 1_000_000,
  sourceLanguage: 'en',
  targetLanguage: 'uz',
  consent: { contentRights: true, aiDisclosure: true },
};

describe('createProjectRequestSchema', () => {
  it('accepts a valid payload and defaults source to web', () => {
    const parsed = createProjectRequestSchema.parse(validProject);
    expect(parsed.source).toBe('web');
    expect(parsed.targetLanguage).toBe('uz');
  });

  it('accepts null source language for auto-detection', () => {
    const parsed = createProjectRequestSchema.parse({ ...validProject, sourceLanguage: null });
    expect(parsed.sourceLanguage).toBeNull();
  });

  it('refuses to start without both consent boxes', () => {
    expect(
      createProjectRequestSchema.safeParse({
        ...validProject,
        consent: { contentRights: true, aiDisclosure: false },
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown target language', () => {
    expect(
      createProjectRequestSchema.safeParse({ ...validProject, targetLanguage: 'xx' }).success,
    ).toBe(false);
  });
});

describe('listProjectsQuerySchema', () => {
  it('coerces and caps the limit', () => {
    expect(listProjectsQuerySchema.parse({ limit: '10' }).limit).toBe(10);
    expect(listProjectsQuerySchema.parse({}).limit).toBe(20);
    expect(listProjectsQuerySchema.safeParse({ limit: 5000 }).success).toBe(false);
  });
});

describe('translationResultSchema', () => {
  it('validates provider structured output', () => {
    const parsed = translationResultSchema.parse({
      segments: [{ id: 'seg-1', translatedText: 'Salom dunyo' }],
    });
    expect(parsed.segments).toHaveLength(1);
  });

  it('rejects malformed provider output instead of silently accepting it', () => {
    expect(translationResultSchema.safeParse({ segments: [] }).success).toBe(false);
    expect(translationResultSchema.safeParse({ segments: [{ id: 'a' }] }).success).toBe(false);
    expect(translationResultSchema.safeParse({}).success).toBe(false);
  });
});

describe('updateTranscriptRequestSchema', () => {
  it('accepts an edit batch', () => {
    const parsed = updateTranscriptRequestSchema.parse({
      segments: [{ id: 'a', translatedText: 'yangi matn' }],
    });
    expect(parsed.segments[0]?.translatedText).toBe('yangi matn');
  });

  it('rejects an empty batch', () => {
    expect(updateTranscriptRequestSchema.safeParse({ segments: [] }).success).toBe(false);
  });
});
