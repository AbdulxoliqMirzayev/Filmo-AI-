import { notFound } from 'next/navigation';
import { isUiLocale } from '@/lib/i18n';
import { Hero } from '@/components/marketing/hero';
import {
  Faq,
  Features,
  FutureFeatures,
  HowItWorks,
  Languages,
  Limitations,
  PipelineSection,
  Security,
} from '@/components/marketing/sections';

/**
 * Marketing page.
 *
 * Fully static — no client JavaScript is needed to read it, which is what keeps
 * the Vercel deployment cheap and the page fast on a phone in Tashkent.
 */
export default async function MarketingPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isUiLocale(locale)) notFound();

  return (
    <>
      <Hero locale={locale} />
      <HowItWorks locale={locale} />
      <Features locale={locale} />
      <PipelineSection locale={locale} />
      <Languages locale={locale} />
      <Limitations locale={locale} />
      <FutureFeatures locale={locale} />
      <Security locale={locale} />
      <Faq locale={locale} />
    </>
  );
}
