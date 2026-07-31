'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@filmo/shared';
import { formatDate, formatDuration, isTerminalStatus } from '@filmo/shared';
import { Badge, Button, Card, EmptyState, ProgressBar, Skeleton } from '@filmo/ui';
import { ApiError, api } from '@/lib/api';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';

export function DashboardHome({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const result = await api.listProjects({ limit: 24 });
        if (!cancelled) setProjects(result.items);
      } catch (caught) {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.code === 'UNAUTHORIZED') setNeedsAuth(true);
        else setError(t.t('errors.INTERNAL_ERROR'));
        setProjects([]);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (needsAuth) {
    return (
      <div className="container-page py-20">
        <EmptyState
          title={t.t('errors.UNAUTHORIZED')}
          description={t.t('auth.signIn.subtitle')}
          action={
            <Link href={localeHref(locale, '/sign-in')}>
              <Button>{t.t('nav.signIn')}</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const stats = summarize(projects ?? []);

  return (
    <div className="container-page py-10 sm:py-14">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-heading-lg font-semibold text-ink-50">{t.t('dashboard.title')}</h1>
          <p className="mt-2 text-sm text-ink-400">{t.t('dashboard.recentProjects')}</p>
        </div>
        <Link href={localeHref(locale, '/dashboard/new')}>
          <Button size="lg">{t.t('dashboard.newProject')}</Button>
        </Link>
      </div>

      <dl className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ['total', stats.total],
            ['completed', stats.completed],
            ['processing', stats.processing],
            ['failed', stats.failed],
          ] as const
        ).map(([key, value]) => (
          <Card key={key} className="p-4">
            <dt className="text-xs uppercase tracking-wide text-ink-500">
              {t.t(`dashboard.stats.${key}`)}
            </dt>
            <dd className="mt-1.5 font-mono text-2xl font-semibold text-ink-50">
              {projects === null ? '—' : value}
            </dd>
          </Card>
        ))}
      </dl>

      {error ? (
        <p role="alert" className="mt-6 text-sm text-danger-400">
          {error}
        </p>
      ) : null}

      <div className="mt-10">
        {projects === null ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <Skeleton key={index} className="h-40" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            title={t.t('dashboard.empty.title')}
            description={t.t('dashboard.empty.description')}
            action={
              <Link href={localeHref(locale, '/dashboard/new')}>
                <Button>{t.t('dashboard.empty.action')}</Button>
              </Link>
            }
          />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <li key={project.id}>
                <ProjectCard project={project} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ProjectCard({ project, locale }: { project: ProjectSummary; locale: UiLocale }) {
  const t = createTranslator(locale);
  const terminal = isTerminalStatus(project.status);

  const tone =
    project.status === 'COMPLETED'
      ? 'success'
      : project.status === 'FAILED'
        ? 'danger'
        : project.status === 'CANCELLED' || project.status === 'EXPIRED'
          ? 'neutral'
          : 'brand';

  return (
    <Link
      href={localeHref(locale, `/dashboard/projects/${project.id}`)}
      className="block h-full rounded-3xl transition-transform duration-200 ease-smooth hover:-translate-y-0.5"
    >
      <Card className="flex h-full flex-col p-5 transition-colors hover:border-ink-700">
        <div className="flex items-start justify-between gap-3">
          <h2 className="line-clamp-2 text-sm font-semibold text-ink-50">{project.title}</h2>
          <Badge tone={tone} className="shrink-0">
            {t.t(`stages.${project.status}`)}
          </Badge>
        </div>

        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-ink-500">
          <span>{(project.detectedLanguage ?? project.sourceLanguage ?? 'auto').toUpperCase()}</span>
          <span aria-hidden="true">→</span>
          <span className="text-brand-300">{project.targetLanguage.toUpperCase()}</span>
          {project.durationMs ? <span>· {formatDuration(project.durationMs)}</span> : null}
        </p>

        {!terminal ? (
          <div className="mt-4">
            <ProgressBar
              value={project.progress}
              label={t.t('a11y.progressLabel', { percent: project.progress })}
            />
            <p className="mt-2 text-xs text-ink-400">{t.t(`stages.${project.status}`)}</p>
          </div>
        ) : null}

        <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs text-ink-500">
          <span>{formatDate(project.createdAt, locale)}</span>
          <Badge tone="neutral">{t.t(`project.source.${project.source}`)}</Badge>
        </div>
      </Card>
    </Link>
  );
}

function summarize(projects: ProjectSummary[]) {
  return {
    total: projects.length,
    completed: projects.filter((p) => p.status === 'COMPLETED').length,
    processing: projects.filter((p) => !isTerminalStatus(p.status)).length,
    failed: projects.filter((p) => p.status === 'FAILED').length,
  };
}
