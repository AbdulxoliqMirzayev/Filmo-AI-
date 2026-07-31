import type { UiLocale } from './languages.js';

/** BCP-47 tags used for Intl formatting. */
const INTL_LOCALES: Record<UiLocale, string> = {
  uz: 'uz-Latn-UZ',
  ru: 'ru-RU',
  en: 'en-US',
};

export function intlLocale(locale: UiLocale): string {
  return INTL_LOCALES[locale] ?? 'en-US';
}

export function formatNumber(value: number, locale: UiLocale): string {
  return new Intl.NumberFormat(intlLocale(locale)).format(value);
}

export function formatDate(value: Date | string, locale: UiLocale): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatRelativeTime(value: Date | string, locale: UiLocale, now = new Date()): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const diffSeconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' });

  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ];

  for (const [unit, seconds] of units) {
    if (Math.abs(diffSeconds) >= seconds) {
      return rtf.format(Math.round(diffSeconds / seconds), unit);
    }
  }
  return rtf.format(diffSeconds, 'second');
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatFileSize(bytes: number, locale: UiLocale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted = new Intl.NumberFormat(intlLocale(locale), {
    maximumFractionDigits: value < 10 && unitIndex > 0 ? 1 : 0,
  }).format(value);
  return `${formatted} ${BYTE_UNITS[unitIndex]}`;
}

/** `mm:ss` (or `h:mm:ss`) — the universal media reading, locale-independent. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** Spelled-out duration for screen readers and Telegram text. */
export function formatDurationLong(ms: number, locale: UiLocale): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  const words: Record<UiLocale, { min: string; sec: string }> = {
    uz: { min: 'daq', sec: 'son' },
    ru: { min: 'мин', sec: 'сек' },
    en: { min: 'min', sec: 'sec' },
  };
  const w = words[locale] ?? words.en;
  if (minutes === 0) return `${formatNumber(seconds, locale)} ${w.sec}`;
  if (seconds === 0) return `${formatNumber(minutes, locale)} ${w.min}`;
  return `${formatNumber(minutes, locale)} ${w.min} ${formatNumber(seconds, locale)} ${w.sec}`;
}

export function formatPercent(value: number, locale: UiLocale): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(Math.min(1, Math.max(0, value)));
}

/**
 * Strip anything that could escape a storage prefix or a shell.
 * Storage keys themselves are random — this only preserves a readable suffix.
 */
export function sanitizeFilename(filename: string, maxLength = 96): string {
  const base = filename.split(/[/\\]/).pop() ?? 'file';
  const cleaned = base
    .normalize('NFKD')
    .split('')
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code > 31 && code !== 127;
    })
    .join('')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[.]+/, '')
    .replace(/_{2,}/g, '_')
    .slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : 'file';
}

export function fileExtension(filename: string): string {
  const cleaned = sanitizeFilename(filename);
  const idx = cleaned.lastIndexOf('.');
  return idx > 0 ? cleaned.slice(idx).toLowerCase() : '';
}
