import { createTranslator, type Translator } from '@filmo/i18n';
import { DEFAULT_UI_LOCALE, isUiLocale, type UiLocale } from '@filmo/shared';

export type { Translator, UiLocale };
export { createTranslator, isUiLocale, DEFAULT_UI_LOCALE };

/** Narrow a route param to a locale, falling back to the default. */
export function toLocale(value: string | undefined): UiLocale {
  return isUiLocale(value) ? value : DEFAULT_UI_LOCALE;
}

/** Build an in-locale href: `localeHref('uz', '/dashboard')` -> `/uz/dashboard`. */
export function localeHref(locale: UiLocale, path = ''): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `/${locale}${normalized === '/' ? '' : normalized}`;
}

/** Swap the locale on the current path, preserving the rest of the URL. */
export function switchLocalePath(pathname: string, nextLocale: UiLocale): string {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length > 0 && isUiLocale(segments[0])) {
    segments[0] = nextLocale;
  } else {
    segments.unshift(nextLocale);
  }
  return `/${segments.join('/')}`;
}

export const LOCALE_LABELS: Record<UiLocale, { label: string; flag: string }> = {
  uz: { label: "O'zbekcha", flag: '🇺🇿' },
  ru: { label: 'Русский', flag: '🇷🇺' },
  en: { label: 'English', flag: '🇬🇧' },
};
