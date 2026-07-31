import Link from 'next/link';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';
import { Logo } from './logo';

export function SiteFooter({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const year = new Date().getFullYear();

  const columns = [
    {
      title: t.t('footer.product'),
      links: [
        { href: '#features', label: t.t('nav.features') },
        { href: '#how-it-works', label: t.t('nav.howItWorks') },
        { href: '#languages', label: t.t('nav.languages') },
        { href: '#future', label: t.t('nav.future') },
      ],
    },
    {
      title: t.t('footer.legal'),
      links: [
        { href: localeHref(locale, '/privacy'), label: t.t('footer.privacy') },
        { href: localeHref(locale, '/privacy#delete'), label: t.t('footer.dataDeletion') },
      ],
    },
  ];

  return (
    <footer className="mt-24 border-t border-ink-800 bg-ink-950">
      <div className="container-page py-14">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <div className="flex items-center gap-2.5">
              <Logo className="h-8 w-8" />
              <span className="text-lg font-semibold text-ink-50">{t.t('brand.name')}</span>
            </div>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-ink-400">
              {t.t('brand.tagline')}
            </p>

            {/*
              The AI-voice disclosure appears on every page of the site, not
              only next to a result. It is a product promise, not a footnote.
            */}
            <p className="mt-6 max-w-md rounded-xl border border-ink-800 bg-ink-900/60 p-3 text-xs leading-relaxed text-ink-400">
              {t.t('footer.disclosure')}
            </p>
          </div>

          {columns.map((column) => (
            <div key={column.title}>
              <h3 className="text-sm font-semibold text-ink-100">{column.title}</h3>
              <ul className="mt-4 space-y-2.5">
                {column.links.map((link) => (
                  <li key={`${column.title}-${link.href}`}>
                    <Link
                      href={link.href}
                      className="text-sm text-ink-400 transition-colors hover:text-ink-100"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-ink-800 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-ink-500">
            © {year} {t.t('brand.name')}. {t.t('footer.rights')}
          </p>
          <p className="text-xs text-ink-500">{t.t('footer.builtWith')}</p>
        </div>
      </div>
    </footer>
  );
}
