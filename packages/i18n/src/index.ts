import { DEFAULT_UI_LOCALE, UI_LOCALES, isUiLocale, type UiLocale } from '@filmo/shared';
import en from '../locales/en.json' with { type: 'json' };
import ru from '../locales/ru.json' with { type: 'json' };
import uz from '../locales/uz.json' with { type: 'json' };

/**
 * Tiny, dependency-free i18n.
 *
 * Why not an i18n library? The surface we need is: nested key lookup,
 * `{placeholder}` interpolation and a hard guarantee that every key exists in
 * all three locales (enforced by a test). Everything else would be weight.
 *
 * `en` is the shape of record — `Messages` is derived from it, so a key added
 * to English but forgotten elsewhere is a *type* error in consumers and a test
 * failure here.
 */
export type Messages = typeof en;

export const messages: Record<UiLocale, Messages> = {
  uz: uz as Messages,
  ru: ru as Messages,
  en,
};

export { UI_LOCALES, DEFAULT_UI_LOCALE, isUiLocale };
export type { UiLocale };

/** Dot-separated paths into the message tree, e.g. `hero.title`. */
export type MessageKey = NestedKeys<Messages>;

type NestedKeys<T> = T extends string
  ? never
  : {
      [K in keyof T & string]: T[K] extends string ? K : `${K}.${NestedKeys<T[K]>}`;
    }[keyof T & string];

export type TranslateValues = Record<string, string | number>;

function lookup(source: unknown, key: string): string | undefined {
  const parts = key.split('.');
  let current: unknown = source;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : undefined;
}

export function interpolate(template: string, values?: TranslateValues): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : String(value);
  });
}

export type Translator = {
  locale: UiLocale;
  t: (key: MessageKey | string, values?: TranslateValues) => string;
  /** Raw access for arrays/objects (e.g. iterating FAQ items). */
  raw: <T = unknown>(key: string) => T | undefined;
  has: (key: string) => boolean;
};

/**
 * Build a translator for a locale.
 *
 * Missing keys fall back to English, then to the key itself — a visibly wrong
 * string in the UI beats a crash, and the fallback is loud enough to notice.
 */
export function createTranslator(locale: UiLocale): Translator {
  const primary = messages[locale] ?? messages[DEFAULT_UI_LOCALE];

  return {
    locale,
    t(key, values) {
      const template = lookup(primary, key) ?? lookup(messages.en, key);
      if (template === undefined) return key;
      return interpolate(template, values);
    },
    raw<T>(key: string): T | undefined {
      const parts = key.split('.');
      let current: unknown = primary;
      for (const part of parts) {
        if (current === null || typeof current !== 'object') return undefined;
        current = (current as Record<string, unknown>)[part];
      }
      return current as T | undefined;
    },
    has(key) {
      return lookup(primary, key) !== undefined;
    },
  };
}

/** Negotiate a UI locale from an `Accept-Language` header or Telegram code. */
export function resolveLocale(candidate: string | null | undefined): UiLocale {
  if (!candidate) return DEFAULT_UI_LOCALE;

  const tags = candidate
    .split(',')
    .map((part) => {
      const [tag = '', q = 'q=1'] = part.trim().split(';');
      return { tag: tag.trim().toLowerCase(), q: Number.parseFloat(q.replace('q=', '')) || 0 };
    })
    .sort((a, b) => b.q - a.q);

  for (const { tag } of tags) {
    const base = tag.split('-')[0] ?? '';
    if (isUiLocale(base)) return base;
    // Telegram reports `uz`, but some clients send `uz-Latn` or `uz-Cyrl`.
    if (base === 'kk' || base === 'ky' || base === 'tg') return 'ru';
  }
  return DEFAULT_UI_LOCALE;
}

/** Localised error message for an error code, with detail interpolation. */
export function translateError(
  locale: UiLocale,
  code: string,
  details?: Record<string, unknown>,
): string {
  const t = createTranslator(locale);
  const values: TranslateValues = {};
  for (const [key, value] of Object.entries(details ?? {})) {
    if (typeof value === 'string' || typeof value === 'number') values[key] = value;
  }
  return t.t(`errors.${code}`, values);
}

/** Localised stage label used by the web progress view and the bot. */
export function translateStage(locale: UiLocale, stage: string): string {
  return createTranslator(locale).t(`stages.${stage}`);
}
