import { notFound } from 'next/navigation';
import { ProjectView } from '@/components/dashboard/project-view';
import { createTranslator, isUiLocale } from '@/lib/i18n';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};
  return { title: createTranslator(locale).t('project.detail'), robots: { index: false } };
}

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  if (!isUiLocale(locale)) notFound();
  return <ProjectView locale={locale} projectId={id} />;
}
