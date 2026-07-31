import { notFound } from 'next/navigation';
import { DashboardHome } from '@/components/dashboard/dashboard-home';
import { createTranslator, isUiLocale } from '@/lib/i18n';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};
  return { title: createTranslator(locale).t('dashboard.title'), robots: { index: false } };
}

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();
  return <DashboardHome locale={locale} />;
}
