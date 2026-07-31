import { notFound } from 'next/navigation';
import { UploadWizard } from '@/components/dashboard/upload-wizard';
import { createTranslator, isUiLocale } from '@/lib/i18n';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};
  return { title: createTranslator(locale).t('wizard.title'), robots: { index: false } };
}

export default async function NewProjectPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();
  return <UploadWizard locale={locale} />;
}
