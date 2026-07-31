import { describe, expect, it } from 'vitest';
import {
  UI_LOCALES,
  checkLanguagePair,
  getLanguage,
  isUiLocale,
  sourceLanguages,
  targetLanguages,
} from '../languages.js';

describe('UI locales', () => {
  it('exposes exactly uz, ru, en', () => {
    expect([...UI_LOCALES]).toEqual(['uz', 'ru', 'en']);
  });

  it('rejects non-locales', () => {
    expect(isUiLocale('uz')).toBe(true);
    expect(isUiLocale('tr')).toBe(false);
    expect(isUiLocale(42)).toBe(false);
  });
});

describe('language capability registry', () => {
  it('marks Uzbek TTS as experimental rather than pretending it is production-grade', () => {
    const uz = getLanguage('uz');
    expect(uz?.tts).toBe('experimental');
  });

  it('excludes disabled languages from the target list', () => {
    const codes = targetLanguages().map((l) => l.code);
    expect(codes).not.toContain('tk');
    expect(codes).toContain('en');
  });

  it('excludes transcription-disabled languages from the source list', () => {
    expect(sourceLanguages().map((l) => l.code)).not.toContain('tk');
  });
});

describe('checkLanguagePair', () => {
  it('accepts a fully supported pair', () => {
    const result = checkLanguagePair('en', 'ru');
    expect(result).toMatchObject({ ok: true, status: 'supported' });
  });

  it('downgrades the whole job to experimental if any leg is experimental', () => {
    const result = checkLanguagePair('en', 'uz');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe('experimental');
      expect(result.warnings).toContain('tts:uz');
    }
  });

  it('allows auto-detected source', () => {
    const result = checkLanguagePair(null, 'en');
    expect(result).toMatchObject({ ok: true, status: 'supported' });
  });

  it('rejects a disabled target', () => {
    expect(checkLanguagePair('en', 'tk')).toEqual({ ok: false, reason: 'TARGET_UNSUPPORTED' });
  });

  it('rejects unknown codes', () => {
    expect(checkLanguagePair('en', 'xx')).toEqual({ ok: false, reason: 'UNKNOWN_LANGUAGE' });
    expect(checkLanguagePair('xx', 'en')).toEqual({ ok: false, reason: 'UNKNOWN_LANGUAGE' });
  });
});
