import {
  FUTURE_FEATURES,
  LANGUAGE_CAPABILITIES,
  MVP_LIMITATIONS,
  PIPELINE_STAGES,
} from '@filmo/shared';
import { Badge, Card, CapabilityBadge, Section, SectionHeading } from '@filmo/ui';
import { createTranslator, type UiLocale } from '@/lib/i18n';

// ---------------------------------------------------------------------------
// How it works
// ---------------------------------------------------------------------------

const HOW_STEPS = ['upload', 'understand', 'translate', 'dub'] as const;

export function HowItWorks({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="how-it-works">
      <div className="container-page">
        <SectionHeading title={t.t('howItWorks.title')} subtitle={t.t('howItWorks.subtitle')} />

        <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {HOW_STEPS.map((step, index) => (
            <li key={step}>
              <Card className="h-full transition-colors duration-300 hover:border-ink-700">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-gradient-soft font-mono text-sm font-semibold text-brand-200">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="mt-5 text-base font-semibold text-ink-50">
                  {t.t(`howItWorks.steps.${step}.title`)}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-ink-400">
                  {t.t(`howItWorks.steps.${step}.description`)}
                </p>
              </Card>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

const FEATURE_KEYS = [
  'transcription',
  'diarization',
  'contextTranslation',
  'voiceMapping',
  'timing',
  'background',
  'multiSurface',
  'privacy',
] as const;

export function Features({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="features" className="border-y border-ink-900 bg-ink-950/40">
      <div className="container-page">
        <SectionHeading title={t.t('features.title')} subtitle={t.t('features.subtitle')} />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURE_KEYS.map((key) => (
            <Card key={key} className="h-full p-5 transition-colors hover:border-ink-700">
              <h3 className="text-sm font-semibold text-ink-50">
                {t.t(`features.items.${key}.title`)}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">
                {t.t(`features.items.${key}.description`)}
              </p>
            </Card>
          ))}
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

export function PipelineSection({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const stages = PIPELINE_STAGES.filter((stage) => stage !== 'UPLOADED');

  return (
    <Section id="pipeline">
      <div className="container-page">
        <SectionHeading title={t.t('pipeline.title')} subtitle={t.t('pipeline.subtitle')} />

        {/* Horizontal scroll on mobile beats cramming 11 stages into 320px. */}
        <ol className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:grid lg:grid-cols-4 lg:overflow-visible xl:grid-cols-6">
          {stages.map((stage, index) => (
            <li
              key={stage}
              className="min-w-[210px] snap-start lg:min-w-0"
            >
              <div className="h-full rounded-2xl border border-ink-800 bg-ink-900/50 p-4">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-brand-400">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-px flex-1 bg-gradient-to-r from-brand-500/60 to-transparent"
                  />
                </div>
                <p className="mt-3 text-sm font-medium text-ink-100">{t.t(`stages.${stage}`)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

export function Languages({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="languages" className="border-y border-ink-900 bg-ink-950/40">
      <div className="container-page">
        <SectionHeading
          title={t.t('languagesSection.title')}
          subtitle={t.t('languagesSection.subtitle')}
        />

        <div className="surface overflow-hidden p-0">
          {/* The table scrolls inside its own container — the page never does. */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <caption className="sr-only">{t.t('languagesSection.title')}</caption>
              <thead>
                <tr className="border-b border-ink-800 bg-ink-900/60">
                  <th scope="col" className="px-5 py-3.5 text-left font-medium text-ink-300">
                    {t.t('languagesSection.columns.language')}
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-left font-medium text-ink-300">
                    {t.t('languagesSection.columns.transcription')}
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-left font-medium text-ink-300">
                    {t.t('languagesSection.columns.tts')}
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-left font-medium text-ink-300">
                    {t.t('languagesSection.columns.translation')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {LANGUAGE_CAPABILITIES.map((language) => (
                  <tr key={language.code} className="border-b border-ink-800/60 last:border-0">
                    <th scope="row" className="px-5 py-3 text-left font-normal">
                      <span className="font-medium text-ink-100">{language.nativeName}</span>
                      <span className="ml-2 font-mono text-xs uppercase text-ink-500">
                        {language.code}
                      </span>
                      {language.noteKey ? (
                        <span className="mt-1 block max-w-xs text-xs leading-relaxed text-ink-500">
                          {t.t(`languagesSection.notes.${language.noteKey}`)}
                        </span>
                      ) : null}
                    </th>
                    <td className="px-5 py-3">
                      <CapabilityBadge
                        status={language.transcription}
                        label={t.t(`languagesSection.status.${language.transcription}`)}
                      />
                    </td>
                    <td className="px-5 py-3">
                      <CapabilityBadge
                        status={language.tts}
                        label={t.t(`languagesSection.status.${language.tts}`)}
                      />
                    </td>
                    <td className="px-5 py-3">
                      <CapabilityBadge
                        status={language.translation}
                        label={t.t(`languagesSection.status.${language.translation}`)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <dl className="mt-6 grid gap-3 sm:grid-cols-3">
          {(['supported', 'experimental', 'disabled'] as const).map((status) => (
            <div key={status} className="rounded-xl border border-ink-800 bg-ink-900/40 p-4">
              <dt className="mb-2">
                <CapabilityBadge
                  status={status}
                  label={t.t(`languagesSection.status.${status}`)}
                />
              </dt>
              <dd className="text-xs leading-relaxed text-ink-400">
                {t.t(`languagesSection.statusHint.${status}`)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Limitations — the honesty section
// ---------------------------------------------------------------------------

export function Limitations({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="limitations">
      <div className="container-page">
        <SectionHeading title={t.t('limitations.title')} subtitle={t.t('limitations.subtitle')} />

        <ul className="mx-auto grid max-w-4xl gap-3 sm:grid-cols-2">
          {MVP_LIMITATIONS.map((key) => (
            <li
              key={key}
              className="flex items-start gap-3 rounded-2xl border border-ink-800 bg-ink-900/40 p-4"
            >
              <svg
                viewBox="0 0 20 20"
                className="mt-0.5 h-4 w-4 shrink-0 text-ink-500"
                fill="currentColor"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zM7.3 7.3a1 1 0 011.4 0L10 8.6l1.3-1.3a1 1 0 111.4 1.4L11.4 10l1.3 1.3a1 1 0 01-1.4 1.4L10 11.4l-1.3 1.3a1 1 0 01-1.4-1.4L8.6 10 7.3 8.7a1 1 0 010-1.4z"
                  clipRule="evenodd"
                />
              </svg>
              <span className="text-sm leading-relaxed text-ink-300">
                {t.t(`limitations.items.${key}`)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Roadmap
// ---------------------------------------------------------------------------

const STATUS_TONE = {
  soon: 'accent',
  research: 'brand',
  planned: 'neutral',
} as const;

export function FutureFeatures({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="future" className="border-y border-ink-900 bg-ink-950/40">
      <div className="container-page">
        <SectionHeading title={t.t('future.title')} subtitle={t.t('future.subtitle')} />

        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FUTURE_FEATURES.map((feature) => (
            <li key={feature.key}>
              <Card className="h-full p-5 transition-colors hover:border-ink-700">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink-50">
                    {t.t(`future.items.${feature.key}.title`)}
                  </h3>
                  <Badge tone={STATUS_TONE[feature.status]} className="shrink-0">
                    {t.t(`future.status.${feature.status}`)}
                  </Badge>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-ink-400">
                  {t.t(`future.items.${feature.key}.description`)}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Security & consent
// ---------------------------------------------------------------------------

const SECURITY_KEYS = [
  'consent',
  'noCloning',
  'retention',
  'deletion',
  'transport',
  'disclosure',
] as const;

export function Security({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="security">
      <div className="container-page">
        <SectionHeading title={t.t('security.title')} subtitle={t.t('security.subtitle')} />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SECURITY_KEYS.map((key) => (
            <Card key={key} className="h-full p-5">
              <h3 className="text-sm font-semibold text-ink-50">
                {t.t(`security.items.${key}.title`)}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">
                {t.t(`security.items.${key}.description`)}
              </p>
            </Card>
          ))}
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// FAQ
// ---------------------------------------------------------------------------

const FAQ_KEYS = [
  'duration',
  'lipSync',
  'voiceClone',
  'uzbek',
  'background',
  'privacy',
  'telegram',
  'speakers',
] as const;

export function Faq({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  return (
    <Section id="faq" className="border-t border-ink-900 bg-ink-950/40">
      <div className="container-page">
        <SectionHeading title={t.t('faq.title')} />

        {/*
          Native <details>: keyboard-accessible and screen-reader-friendly with
          zero JavaScript, and it still works if hydration fails.
        */}
        <div className="mx-auto max-w-3xl divide-y divide-ink-800 overflow-hidden rounded-3xl border border-ink-800 bg-ink-900/40">
          {FAQ_KEYS.map((key) => (
            <details key={key} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-medium text-ink-100 transition-colors hover:bg-ink-800/40">
                {t.t(`faq.items.${key}.question`)}
                <svg
                  viewBox="0 0 20 20"
                  className="h-4 w-4 shrink-0 text-ink-500 transition-transform duration-200 group-open:rotate-180"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M5 8l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </summary>
              <p className="px-5 pb-5 text-sm leading-relaxed text-ink-400">
                {t.t(`faq.items.${key}.answer`)}
              </p>
            </details>
          ))}
        </div>
      </div>
    </Section>
  );
}
