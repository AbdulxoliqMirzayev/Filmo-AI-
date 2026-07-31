'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@filmo/ui';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';
import { LocaleSwitcher } from './locale-switcher';
import { Logo } from './logo';

export function SiteHeader({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close the mobile menu on Escape — expected behaviour for any overlay.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const links = [
    { href: '#how-it-works', label: t.t('nav.howItWorks') },
    { href: '#features', label: t.t('nav.features') },
    { href: '#languages', label: t.t('nav.languages') },
    { href: '#future', label: t.t('nav.future') },
    { href: '#faq', label: t.t('nav.faq') },
  ];

  return (
    <header
      className={[
        'sticky top-0 z-50 transition-all duration-300 ease-smooth',
        scrolled ? 'border-b border-ink-800 bg-ink-950/85 backdrop-blur-xl' : 'bg-transparent',
      ].join(' ')}
    >
      <div className="container-page flex h-16 items-center justify-between gap-4 sm:h-20">
        <Link
          href={localeHref(locale)}
          className="flex items-center gap-2.5"
          aria-label={t.t('brand.name')}
        >
          <Logo className="h-8 w-8" />
          <span className="text-lg font-semibold tracking-tight text-ink-50">
            {t.t('brand.name')}
          </span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-lg px-3 py-2 text-sm text-ink-300 transition-colors hover:bg-ink-800/60 hover:text-ink-50"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <LocaleSwitcher locale={locale} />

          <Link href={localeHref(locale, '/sign-in')} className="hidden sm:block">
            <Button variant="ghost" size="sm">
              {t.t('nav.signIn')}
            </Button>
          </Link>

          <Link href={localeHref(locale, '/dashboard/new')}>
            <Button size="sm">{t.t('nav.getStarted')}</Button>
          </Link>

          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? t.t('nav.closeMenu') : t.t('nav.openMenu')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-300 hover:bg-ink-800 hover:text-ink-50 lg:hidden"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              {open ? (
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {open ? (
        <nav
          id="mobile-nav"
          aria-label="Mobile"
          className="border-t border-ink-800 bg-ink-950/95 backdrop-blur-xl lg:hidden"
        >
          <div className="container-page flex flex-col py-3">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-3 text-sm text-ink-200 hover:bg-ink-800"
              >
                {link.label}
              </a>
            ))}
            <Link
              href={localeHref(locale, '/sign-in')}
              onClick={() => setOpen(false)}
              className="rounded-lg px-3 py-3 text-sm text-ink-200 hover:bg-ink-800 sm:hidden"
            >
              {t.t('nav.signIn')}
            </Link>
          </div>
        </nav>
      ) : null}
    </header>
  );
}
