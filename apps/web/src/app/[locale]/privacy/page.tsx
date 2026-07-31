import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Alert, Button, Card, Section, SectionHeading } from '@filmo/ui';
import { formatDate } from '@filmo/shared';
import { createTranslator, isUiLocale, localeHref } from '@/lib/i18n';

const SECTION_KEYS = [
  'whatWeStore',
  'howLong',
  'training',
  'sharing',
  'rights',
  'consent',
] as const;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};
  return { title: createTranslator(locale).t('privacy.title') };
}

/**
 * Privacy policy.
 *
 * Every statement here describes a policy that is ACTUALLY implemented in this
 * repository:
 *   - retention          -> apps/worker/src/retention.ts
 *   - project deletion   -> apps/api/src/lib/projects.ts (deleteProject)
 *   - account erasure    -> apps/api/src/lib/erasure.ts
 *   - consent records    -> ConsentRecord rows written on project creation
 *
 * Nothing is claimed that the code does not do.
 */
export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();

  const t = createTranslator(locale);
  // Stamped at build time — this page is static.
  const updated = formatDate(new Date(), locale);

  return (
    <Section className="pt-14">
      <div className="container-page max-w-3xl">
        <SectionHeading title={t.t('privacy.title')} align="left" className="mb-6" />
        <p className="text-sm text-ink-500">{t.t('privacy.updated', { date: updated })}</p>

        <div className="mt-10 space-y-5">
          {SECTION_KEYS.map((key) => (
            <Card key={key}>
              <h2 className="text-base font-semibold text-ink-50">
                {t.t(`privacy.sections.${key}.title`)}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-ink-300">
                {t.t(`privacy.sections.${key}.body`)}
              </p>
            </Card>
          ))}
        </div>

        <div id="delete" className="mt-12 scroll-mt-24">
          <Card className="border-danger-500/30">
            <h2 className="text-base font-semibold text-danger-400">
              {t.t('privacy.deleteData.title')}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-ink-300">
              {t.t('privacy.deleteData.description')}
            </p>

            <Alert tone="info" className="mt-5">
              {t.t('security.items.deletion.description')}
            </Alert>

            <Link href={localeHref(locale, '/dashboard/settings#delete')} className="mt-5 inline-block">
              <Button variant="danger">{t.t('privacy.deleteData.submit')}</Button>
            </Link>
          </Card>
        </div>

        <Alert tone="info" className="mt-8">
          {t.t('footer.disclosure')}
        </Alert>
      </div>
    </Section>
  );
}
