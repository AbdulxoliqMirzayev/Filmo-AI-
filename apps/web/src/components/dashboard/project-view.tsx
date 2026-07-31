'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectDetail } from '@filmo/shared';
import {
  OPENAI_VOICE_PRESETS,
  PIPELINE_STAGES,
  completedStages,
  formatDuration,
  isTerminalStatus,
  targetLanguages,
} from '@filmo/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardRaised,
  ProgressBar,
  Select,
  Skeleton,
  SpeakerChip,
} from '@filmo/ui';
import { API_URL, ApiError, api } from '@/lib/api';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';

/**
 * Project screen — processing AND result in one component.
 *
 * Progress survives a refresh because it is read from the server, not held in
 * React state: on mount we fetch the project, then subscribe to Server-Sent
 * Events for live updates. If SSE is unavailable (a proxy that buffers, an old
 * browser) we fall back to polling, so the page always makes progress.
 */
export function ProjectView({ locale, projectId }: { locale: UiLocale; projectId: string }) {
  const t = createTranslator(locale);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);

  const load = useCallback(async () => {
    try {
      const detail = await api.getProject(projectId);
      setProject(detail);
      return detail;
    } catch (caught) {
      setError(
        caught instanceof ApiError ? t.t(`errors.${caught.code}`) : t.t('errors.INTERNAL_ERROR'),
      );
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    void (async () => {
      const detail = await load();
      if (cancelled || !detail?.job) return;
      if (isTerminalStatus(detail.status)) return;

      const source = new EventSource(`${API_URL}/v1/jobs/${detail.job.id}/events`, {
        withCredentials: true,
      });
      eventSourceRef.current = source;

      source.addEventListener('progress', (event) => {
        const data = JSON.parse((event as MessageEvent).data) as {
          status: ProjectDetail['status'];
          progress: number;
        };
        setProject((current) =>
          current ? { ...current, status: data.status, progress: data.progress } : current,
        );
      });

      source.addEventListener('done', () => {
        source.close();
        // Re-fetch rather than trusting the event: the result URLs, transcript
        // and speaker list all appear only once the job finishes.
        void load();
      });

      source.addEventListener('error', () => {
        source.close();
        eventSourceRef.current = null;
        // Fall back to polling so a proxy that eats SSE does not freeze the UI.
        if (!pollTimer) {
          pollTimer = setInterval(() => {
            void load().then((next) => {
              if (next && isTerminalStatus(next.status) && pollTimer) {
                clearInterval(pollTimer);
                pollTimer = null;
              }
            });
          }, 4_000);
        }
      });
    })();

    return () => {
      cancelled = true;
      eventSourceRef.current?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [load]);

  if (error && !project) {
    return (
      <div className="container-page py-16">
        <Alert tone="danger">{error}</Alert>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="container-page space-y-4 py-12">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const terminal = isTerminalStatus(project.status);
  const done = project.status === 'COMPLETED';

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? t.t(`errors.${caught.code}`) : t.t('errors.INTERNAL_ERROR'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container-page max-w-5xl py-10 sm:py-14">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-heading-lg font-semibold text-ink-50">{project.title}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-ink-500">
            <span>
              {(project.detectedLanguage ?? project.sourceLanguage ?? 'auto').toUpperCase()}
            </span>
            <span aria-hidden="true">→</span>
            <span className="text-brand-300">{project.targetLanguage.toUpperCase()}</span>
            {project.durationMs ? <span>· {formatDuration(project.durationMs)}</span> : null}
          </p>
        </div>
        <Link href={localeHref(locale, '/dashboard')}>
          <Button variant="ghost" size="sm">
            {t.t('common.back')}
          </Button>
        </Link>
      </div>

      {/*
        Demo-mode banner. A result produced by the offline adapters must never
        be presentable as a genuine AI dub — so we say so, loudly, at the top.
      */}
      {project.demoMode ? (
        <Alert tone="warn" className="mt-6">
          {done ? t.t('result.demoNote') : t.t('processing.demoBanner')}
        </Alert>
      ) : null}

      {project.capabilityStatus === 'experimental' ? (
        <Alert tone="warn" className="mt-4">
          {t.t('result.experimentalNote')}
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" className="mt-4">
          {error}
        </Alert>
      ) : null}

      {!terminal ? (
        <ProcessingPanel project={project} locale={locale} busy={busy} onCancel={() => act(() => api.cancelProject(project.id))} />
      ) : null}

      {project.status === 'FAILED' || project.status === 'CANCELLED' ? (
        <Card className="mt-8">
          <Alert tone={project.status === 'FAILED' ? 'danger' : 'info'}>
            {project.job?.errorCode
              ? t.t(`errors.${project.job.errorCode}`)
              : t.t('processing.cancelled')}
          </Alert>
          <Button
            className="mt-5"
            loading={busy}
            onClick={() => void act(() => api.retryProject(project.id))}
          >
            {t.t('processing.retry')}
          </Button>
        </Card>
      ) : null}

      {project.status === 'EXPIRED' ? (
        <Alert tone="info" className="mt-8">
          {t.t('result.expired')}
        </Alert>
      ) : null}

      {done ? (
        <ResultPanel
          project={project}
          locale={locale}
          busy={busy}
          onAction={act}
        />
      ) : null}

      {project.segments.length > 0 ? (
        <TranscriptPanel project={project} locale={locale} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ProcessingPanel({
  project,
  locale,
  busy,
  onCancel,
}: {
  project: ProjectDetail;
  locale: UiLocale;
  busy: boolean;
  onCancel: () => void;
}) {
  const t = createTranslator(locale);
  const done = completedStages(project.status);
  const visible = PIPELINE_STAGES.filter((stage) => stage !== 'COMPLETED');

  return (
    <CardRaised className="mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink-50">{t.t('processing.title')}</h2>
          <p className="mt-1 text-sm text-ink-400">{t.t('processing.subtitle')}</p>
        </div>
        <span className="font-mono text-2xl font-semibold text-brand-300" data-testid="progress-value">
          {project.progress}%
        </span>
      </div>

      <ProgressBar
        className="mt-5"
        value={project.progress}
        label={t.t('a11y.progressLabel', { percent: project.progress })}
      />

      <p className="mt-4 text-sm text-ink-200" data-testid="current-stage">
        <span className="text-ink-500">{t.t('processing.currentStage')}: </span>
        {t.t(`stages.${project.status}`)}
      </p>

      <ol className="mt-6 grid gap-1.5 sm:grid-cols-2">
        {visible.map((stage) => {
          const isDone = (done as string[]).includes(stage);
          const isActive = stage === project.status;
          return (
            <li
              key={stage}
              className={[
                'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm',
                isActive ? 'bg-brand-500/10 text-brand-100' : '',
                isDone ? 'text-ink-400' : '',
                !isDone && !isActive ? 'text-ink-600' : '',
              ].join(' ')}
            >
              <span
                aria-hidden="true"
                className={[
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  isDone ? 'bg-success-500' : isActive ? 'bg-brand-400' : 'bg-ink-700',
                ].join(' ')}
              />
              {t.t(`stages.${stage}`)}
            </li>
          );
        })}
      </ol>

      <Button variant="ghost" className="mt-6" loading={busy} onClick={onCancel}>
        {t.t('processing.cancel')}
      </Button>
    </CardRaised>
  );
}

// ---------------------------------------------------------------------------

function ResultPanel({
  project,
  locale,
  busy,
  onAction,
}: {
  project: ProjectDetail;
  locale: UiLocale;
  busy: boolean;
  onAction: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const t = createTranslator(locale);
  const [voices, setVoices] = useState<Record<string, string>>(
    Object.fromEntries(project.speakers.map((s) => [s.id, s.voiceId])),
  );
  const [newLanguage, setNewLanguage] = useState(project.targetLanguage);

  const hasOverflow = project.segments.some((segment) =>
    'overflow' in segment ? Boolean((segment as { overflow?: boolean }).overflow) : false,
  );

  return (
    <div className="mt-8 space-y-6">
      <CardRaised>
        <h2 className="text-base font-semibold text-ink-50">{t.t('result.title')}</h2>

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <figure>
            <figcaption className="mb-2 text-xs uppercase tracking-wide text-ink-500">
              {t.t('result.original')}
            </figcaption>
            {project.originalUrl ? (
              <video
                src={project.originalUrl}
                controls
                preload="metadata"
                aria-label={`${t.t('result.original')} — ${t.t('a11y.videoPlayer')}`}
                className="aspect-video w-full rounded-2xl bg-black"
              />
            ) : (
              <div className="aspect-video w-full rounded-2xl bg-ink-900" />
            )}
          </figure>

          <figure>
            <figcaption className="mb-2 text-xs uppercase tracking-wide text-brand-300">
              {t.t('result.dubbed')}
            </figcaption>
            {project.dubbedUrl ? (
              <video
                src={project.dubbedUrl}
                controls
                preload="metadata"
                data-testid="dubbed-video"
                aria-label={`${t.t('result.dubbed')} — ${t.t('a11y.videoPlayer')}`}
                className="aspect-video w-full rounded-2xl bg-black"
              />
            ) : (
              <div className="aspect-video w-full rounded-2xl bg-ink-900" />
            )}
          </figure>
        </div>

        {/*
          The disclosure sits directly beside the result, always. This is a
          product requirement, not a nice-to-have.
        */}
        <Alert tone="info" className="mt-5">
          {t.t('result.disclosure')}
        </Alert>

        {hasOverflow ? (
          <Alert tone="warn" className="mt-3">
            {t.t('result.overflowWarning')}
          </Alert>
        ) : null}

        {project.dubbedUrl ? (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <a href={project.dubbedUrl} download>
              <Button size="lg">{t.t('result.download')}</Button>
            </a>
            <p className="text-xs text-ink-500">{t.t('result.downloadHint', { time: '1h' })}</p>
          </div>
        ) : null}
      </CardRaised>

      {/* Voice reassignment + regenerate */}
      {project.speakers.length > 0 ? (
        <Card>
          <h3 className="text-sm font-semibold text-ink-50">{t.t('result.speakers')}</h3>

          <ul className="mt-4 space-y-3">
            {project.speakers.map((speaker) => (
              <li key={speaker.id} className="flex flex-wrap items-center gap-3">
                <SpeakerChip label={speaker.label} colorIndex={speaker.colorIndex} />
                <span className="font-mono text-xs text-ink-500">
                  {formatDuration(speaker.totalSpeakingMs)} · {speaker.segmentCount}
                </span>
                <Select
                  aria-label={`${t.t('result.changeVoice')} — ${speaker.label}`}
                  className="ml-auto w-full sm:w-64"
                  value={voices[speaker.id] ?? speaker.voiceId}
                  onChange={(event) =>
                    setVoices((current) => ({ ...current, [speaker.id]: event.target.value }))
                  }
                >
                  {OPENAI_VOICE_PRESETS.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.displayName}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>

          <p className="mt-4 text-xs text-ink-500">{t.t('result.regenerateHint')}</p>

          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              loading={busy}
              onClick={() =>
                void onAction(() =>
                  api.regenerate(project.id, {
                    fromStage: 'GENERATING_VOICES',
                    speakerVoices: voices,
                  }),
                )
              }
            >
              {t.t('result.regenerate')}
            </Button>
          </div>
        </Card>
      ) : null}

      {/* Dub into another language */}
      <Card>
        <h3 className="text-sm font-semibold text-ink-50">{t.t('result.newLanguage')}</h3>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Select
            aria-label={t.t('result.newLanguage')}
            className="w-full sm:w-64"
            value={newLanguage}
            onChange={(event) => setNewLanguage(event.target.value)}
          >
            {targetLanguages().map((language) => (
              <option key={language.code} value={language.code}>
                {language.nativeName}
                {language.tts === 'experimental' ? ' ⚠' : ''}
              </option>
            ))}
          </Select>
          <Button
            variant="secondary"
            loading={busy}
            disabled={newLanguage === project.targetLanguage}
            onClick={() =>
              void onAction(() =>
                api.regenerate(project.id, {
                  targetLanguage: newLanguage,
                  fromStage: 'TRANSLATING',
                }),
              )
            }
          >
            {t.t('result.newLanguage')}
          </Button>
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------

function TranscriptPanel({ project, locale }: { project: ProjectDetail; locale: UiLocale }) {
  const t = createTranslator(locale);
  const colorFor = (speakerId: string) =>
    project.speakers.find((s) => s.id === speakerId)?.colorIndex ?? 0;

  return (
    <Card className="mt-6">
      <h2 className="text-sm font-semibold text-ink-50">{t.t('result.transcript')}</h2>

      <ul className="mt-4 space-y-2.5">
        {project.segments.map((segment) => (
          <li key={segment.id} className="rounded-2xl border border-ink-800 bg-ink-900/50 p-4">
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <SpeakerChip label={segment.speakerId} colorIndex={colorFor(segment.speakerId)} />
              <span className="font-mono text-[11px] text-ink-500">
                {formatDuration(segment.startMs)} → {formatDuration(segment.endMs)}
              </span>
              {segment.confidence !== undefined && segment.confidence < 0.6 ? (
                <Badge tone="warn">{Math.round(segment.confidence * 100)}%</Badge>
              ) : null}
            </div>

            <p className="text-sm leading-relaxed text-ink-300">
              <span className="mr-2 text-xs uppercase tracking-wide text-ink-600">
                {t.t('result.sourceText')}
              </span>
              {segment.sourceText}
            </p>

            {segment.translatedText ? (
              <p className="mt-2 text-sm leading-relaxed text-brand-200">
                <span className="mr-2 text-xs uppercase tracking-wide text-ink-600">
                  {t.t('result.translatedText')}
                </span>
                {segment.translatedText}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
