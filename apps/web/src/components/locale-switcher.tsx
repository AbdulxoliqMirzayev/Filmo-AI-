'use client';

import { useRouter, usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { UI_LOCALES } from '@filmo/shared';
import { cn } from '@filmo/ui';
import { LOCALE_LABELS, createTranslator, switchLocalePath, type UiLocale } from '@/lib/i18n';

/**
 * Interface-language switcher.
 *
 * Note what this does NOT change: the dubbing language. The two are separate
 * concepts in this product — you can browse in Uzbek and dub English into
 * Turkish — so this control never touches a project's target language.
 */
export function LocaleSwitcher({ locale }: { locale: UiLocale }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const t = createTranslator(locale);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const change = (next: UiLocale) => {
    setOpen(false);
    // Persist the choice so a bare URL later keeps the same language.
    document.cookie = `filmo_locale=${next}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    router.push(switchLocalePath(pathname, next));
    router.refresh();
  };

  const current = LOCALE_LABELS[locale];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t.t('nav.selectLanguage')}
        data-testid="locale-switcher"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900/60 px-2.5 text-sm text-ink-200 transition-colors hover:border-ink-600 hover:text-ink-50"
      >
        <span aria-hidden="true">{current?.flag}</span>
        <span className="hidden sm:inline">{locale.toUpperCase()}</span>
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open ? (
        <ul
          role="listbox"
          aria-label={t.t('nav.selectLanguage')}
          className="absolute right-0 top-full z-50 mt-2 w-44 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 py-1 shadow-lifted"
        >
          {UI_LOCALES.map((value) => (
            <li key={value} role="option" aria-selected={value === locale}>
              <button
                type="button"
                onClick={() => change(value)}
                data-testid={`locale-option-${value}`}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm transition-colors',
                  value === locale
                    ? 'bg-brand-500/15 text-brand-200'
                    : 'text-ink-200 hover:bg-ink-800',
                )}
              >
                <span aria-hidden="true">{LOCALE_LABELS[value].flag}</span>
                {LOCALE_LABELS[value].label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
