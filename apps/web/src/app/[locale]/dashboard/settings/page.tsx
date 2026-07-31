import { notFound } from 'next/navigation';
import { SettingsView } from '@/components/dashboard/settings-view';
import { createTranslator, isUiLocale } from '@/lib/i18n';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};
  return { title: createTranslator(locale).t('dashboard.settings.title'), robots: { index: false } };
}

export default async function SettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();
  return <SettingsView locale={locale} />;
}
