import { notFound } from 'next/navigation';
import { AuthForm } from '@/components/auth-form';
import { createTranslator, isUiLocale } from '@/lib/i18n';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return {};
  return { title: createTranslator(locale).t('auth.signUp.title') };
}

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();
  return <AuthForm locale={locale} mode="sign-up" />;
}
