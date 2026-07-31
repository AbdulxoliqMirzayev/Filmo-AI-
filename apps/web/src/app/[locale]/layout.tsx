import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { UI_LOCALES } from '@filmo/shared';
import { createTranslator, isUiLocale } from '@/lib/i18n';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';

/** Pre-render all three locales at build time. */
export function generateStaticParams() {
  return UI_LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};

  const t = createTranslator(locale);
  return {
    title: { default: `${t.t('brand.name')} — ${t.t('brand.tagline')}`, template: '%s · Filmo AI' },
    description: t.t('hero.subtitle'),
    alternates: {
      canonical: `/${locale}`,
      // Tells search engines the three locales are translations of each other
      // rather than duplicate content.
      languages: Object.fromEntries(UI_LOCALES.map((l) => [l, `/${l}`])),
    },
    openGraph: {
      title: `${t.t('brand.name')} — ${t.t('brand.tagline')}`,
      description: t.t('hero.subtitle'),
      locale,
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();

  const t = createTranslator(locale);

  return (
    <html lang={locale} dir="ltr" className="dark">
      <body className="min-h-screen bg-ink-950">
        {/* Keyboard users get past the nav in one keystroke. */}
        <a href="#main" className="skip-link">
          {t.t('a11y.skipToContent')}
        </a>

        <div className="relative flex min-h-screen flex-col">
          {/* Decorative background: pointer-events-none so it never eats clicks. */}
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 -z-10 bg-hero-glow"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 -z-10 bg-grid-lines bg-grid opacity-40 [mask-image:radial-gradient(70%_50%_at_50%_0%,black,transparent)]"
          />

          <SiteHeader locale={locale} />
          <main id="main" className="flex-1">
            {children}
          </main>
          <SiteFooter locale={locale} />
        </div>
      </body>
    </html>
  );
}
