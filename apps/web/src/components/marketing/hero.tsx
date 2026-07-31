import Link from 'next/link';
import { Badge, Button } from '@filmo/ui';
import { targetLanguages } from '@filmo/shared';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';
import { PipelinePreview } from './pipeline-preview';

export function Hero({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const languageCount = targetLanguages().length;

  return (
    <section className="relative overflow-hidden pt-16 sm:pt-24">
      <div className="container-page">
        <div className="mx-auto max-w-3xl text-center">
          <Badge tone="brand" className="animate-fade-up">
            <span
              aria-hidden="true"
              className="relative flex h-1.5 w-1.5"
            >
              <span className="absolute inline-flex h-full w-full animate-pulse-ring rounded-full bg-brand-400" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-brand-300" />
            </span>
            {t.t('hero.badge')}
          </Badge>

          <h1
            className="mt-7 text-display-lg font-semibold text-ink-50 animate-fade-up"
            style={{ animationDelay: '60ms' }}
          >
            {t.t('hero.title')}
          </h1>

          <p
            className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-ink-300 animate-fade-up"
            style={{ animationDelay: '120ms' }}
          >
            {t.t('hero.subtitle')}
          </p>

          <div
            className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row animate-fade-up"
            style={{ animationDelay: '180ms' }}
          >
            <Link href={localeHref(locale, '/dashboard/new')} className="w-full sm:w-auto">
              <Button size="lg" fullWidth>
                {t.t('hero.cta')}
              </Button>
            </Link>
            <a href="#how-it-works" className="w-full sm:w-auto">
              <Button size="lg" variant="outline" fullWidth>
                {t.t('hero.secondaryCta')}
              </Button>
            </a>
          </div>

          <dl
            className="mx-auto mt-10 flex max-w-xl flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm text-ink-400 animate-fade-up"
            style={{ animationDelay: '240ms' }}
          >
            <div className="flex items-center gap-2">
              <Dot />
              <dd>{t.t('hero.stats.languages', { count: languageCount })}</dd>
            </div>
            <div className="flex items-center gap-2">
              <Dot />
              <dd>{t.t('hero.stats.duration')}</dd>
            </div>
            <div className="flex items-center gap-2">
              <Dot />
              <dd>{t.t('hero.stats.speakers')}</dd>
            </div>
          </dl>
        </div>

        <div className="mt-16 animate-fade-up" style={{ animationDelay: '300ms' }}>
          <PipelinePreview locale={locale} />
        </div>

        {/*
          The AI-voice disclosure sits in the hero, above the fold — not buried
          in a footer. Users should know before they upload.
        */}
        <p className="mt-6 text-center text-xs text-ink-500">{t.t('hero.disclosure')}</p>
      </div>
    </section>
  );
}

function Dot() {
  return <span aria-hidden="true" className="h-1 w-1 rounded-full bg-brand-400" />;
}
