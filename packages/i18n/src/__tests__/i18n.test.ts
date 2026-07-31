import { describe, expect, it } from 'vitest';
import { ERROR_CODES, JOB_STATUSES, UI_LOCALES } from '@filmo/shared';
import { createTranslator, interpolate, messages, resolveLocale, translateError } from '../index.js';

/** Flatten a message tree into dot-paths so locales can be compared key-by-key. */
function flatten(source: unknown, prefix = ''): string[] {
  if (typeof source === 'string') return [prefix];
  if (source === null || typeof source !== 'object') return [];
  return Object.entries(source as Record<string, unknown>).flatMap(([key, value]) =>
    flatten(value, prefix ? `${prefix}.${key}` : key),
  );
}

describe('locale completeness', () => {
  const reference = flatten(messages.en).sort();

  for (const locale of UI_LOCALES) {
    it(`${locale} has exactly the same keys as en`, () => {
      const keys = flatten(messages[locale]).sort();
      const missing = reference.filter((k) => !keys.includes(k));
      const extra = keys.filter((k) => !reference.includes(k));
      expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    });

    it(`${locale} has no empty strings`, () => {
      const empties = flatten(messages[locale]).filter((key) => {
        const translator = createTranslator(locale);
        return translator.t(key).trim().length === 0;
      });
      expect(empties).toEqual([]);
    });
  }
});

describe('coverage of enums', () => {
  for (const locale of UI_LOCALES) {
    it(`${locale} covers every error code`, () => {
      const t = createTranslator(locale);
      const missing = ERROR_CODES.filter((code) => !t.has(`errors.${code}`));
      expect(missing).toEqual([]);
    });

    it(`${locale} covers every job status`, () => {
      const t = createTranslator(locale);
      const missing = JOB_STATUSES.filter((status) => !t.has(`stages.${status}`));
      expect(missing).toEqual([]);
    });
  }
});

describe('interpolation', () => {
  it('substitutes named placeholders', () => {
    expect(interpolate('Salom {name}', { name: 'Ali' })).toBe('Salom Ali');
  });

  it('leaves unknown placeholders visible instead of printing undefined', () => {
    expect(interpolate('Salom {name}')).toBe('Salom {name}');
  });

  it('interpolates error details', () => {
    const message = translateError('en', 'VIDEO_TOO_LONG', { maxDurationSeconds: 300 });
    expect(message).toContain('300');
    expect(message).not.toContain('{');
  });
});

describe('translator fallback', () => {
  it('falls back to English for a missing key rather than crashing', () => {
    const t = createTranslator('uz');
    expect(t.t('definitely.not.a.key')).toBe('definitely.not.a.key');
  });

  it('returns raw structures for iteration', () => {
    const t = createTranslator('ru');
    const items = t.raw<Record<string, unknown>>('faq.items');
    expect(items && Object.keys(items).length).toBeGreaterThan(0);
  });
});

describe('resolveLocale', () => {
  it('reads Accept-Language with quality values', () => {
    expect(resolveLocale('ru-RU,ru;q=0.9,en;q=0.8')).toBe('ru');
    expect(resolveLocale('en-GB,en;q=0.9')).toBe('en');
    expect(resolveLocale('uz-Latn-UZ')).toBe('uz');
  });

  it('falls back to the default locale', () => {
    expect(resolveLocale(null)).toBe('uz');
    expect(resolveLocale('fr-FR')).toBe('uz');
  });

  it('routes nearby Central Asian locales to Russian', () => {
    expect(resolveLocale('kk-KZ')).toBe('ru');
  });
});

describe('AI disclosure', () => {
  it('is present in every locale', () => {
    for (const locale of UI_LOCALES) {
      const t = createTranslator(locale);
      expect(t.t('result.disclosure').length).toBeGreaterThan(10);
      expect(t.t('footer.disclosure').length).toBeGreaterThan(10);
    }
  });
});
