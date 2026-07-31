import { PIPELINE_STAGES, stageRange } from '@filmo/shared';
import { SpeakerChip } from '@filmo/ui';
import { createTranslator, type UiLocale } from '@/lib/i18n';

/**
 * Product preview.
 *
 * A static, honest mock of the processing screen: the same stage names, the
 * same progress model and the same speaker chips the real app uses. It is
 * clearly a preview (no fake "100% complete, download your file" claim) and it
 * is built from the shared stage registry, so it can never drift from the
 * actual pipeline.
 */
export function PipelinePreview({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);

  const visibleStages = PIPELINE_STAGES.filter(
    (stage) => stage !== 'UPLOADED' && stage !== 'COMPLETED',
  );

  // "In progress" snapshot: everything up to TRANSLATING is done.
  const currentStage = 'TRANSLATING' as const;
  const currentIndex = visibleStages.indexOf(currentStage);
  const progress = stageRange(currentStage).start;

  return (
    <div className="mx-auto max-w-5xl">
      <div className="surface-raised overflow-hidden p-0">
        {/* Window chrome */}
        <div className="flex items-center gap-2 border-b border-ink-800 bg-ink-900/80 px-4 py-3">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ink-700" />
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ink-700" />
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ink-700" />
          <span className="ml-3 truncate font-mono text-xs text-ink-500">
            filmo.ai/dashboard/projects
          </span>
        </div>

        <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[1.15fr_1fr]">
          {/* Left: stage list */}
          <div>
            <div className="mb-4 flex items-baseline justify-between">
              <h3 className="text-sm font-semibold text-ink-100">{t.t('pipeline.title')}</h3>
              <span className="font-mono text-sm text-brand-300">{progress}%</span>
            </div>

            <div
              className="h-2 w-full overflow-hidden rounded-full bg-ink-800"
              role="img"
              aria-label={t.t('a11y.progressLabel', { percent: progress })}
            >
              <div
                className="h-full rounded-full bg-brand-gradient"
                style={{ width: `${progress}%` }}
              />
            </div>

            <ul className="mt-5 space-y-1.5">
              {visibleStages.map((stage, index) => {
                const done = index < currentIndex;
                const active = index === currentIndex;
                return (
                  <li
                    key={stage}
                    className={[
                      'flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors',
                      active ? 'bg-brand-500/10 text-brand-100' : '',
                      done ? 'text-ink-400' : '',
                      !done && !active ? 'text-ink-600' : '',
                    ].join(' ')}
                  >
                    <StageIcon done={done} active={active} />
                    <span className="truncate">{t.t(`stages.${stage}`)}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Right: transcript preview */}
          <div className="rounded-2xl border border-ink-800 bg-ink-950/60 p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-ink-500">
              {t.t('result.transcript')}
            </p>
            <ul className="space-y-3">
              {PREVIEW_SEGMENTS.map((segment) => (
                <li key={segment.id} className="rounded-xl bg-ink-900/70 p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <SpeakerChip label={segment.speaker} colorIndex={segment.colorIndex} />
                    <span className="font-mono text-[11px] text-ink-500">{segment.time}</span>
                  </div>
                  <p className="text-sm leading-snug text-ink-200">{segment.source}</p>
                  <p className="mt-1.5 text-sm leading-snug text-brand-200">{segment.translated}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

function StageIcon({ done, active }: { done: boolean; active: boolean }) {
  if (done) {
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-success-500" fill="currentColor" aria-hidden="true">
        <path
          fillRule="evenodd"
          d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.7-9.7a1 1 0 00-1.4-1.4L9 10.2 7.7 8.9a1 1 0 10-1.4 1.4l2 2a1 1 0 001.4 0l4-4z"
          clipRule="evenodd"
        />
      </svg>
    );
  }
  if (active) {
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 animate-spin text-brand-400" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="2.5" opacity="0.25" />
        <path d="M10 3a7 7 0 017 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full border-2 border-ink-700" />
  );
}

/** Illustrative only — clearly a UI mock, not a claimed model output. */
const PREVIEW_SEGMENTS = [
  {
    id: '1',
    speaker: 'SPEAKER_00',
    colorIndex: 0,
    time: '00:04 → 00:07',
    source: 'We shot the whole sequence in a single take.',
    translated: "Butun sahnani bitta dublda suratga oldik.",
  },
  {
    id: '2',
    speaker: 'SPEAKER_01',
    colorIndex: 1,
    time: '00:07 → 00:11',
    source: 'And the lighting held up perfectly.',
    translated: "Yorug'lik esa mukammal darajada saqlanib qoldi.",
  },
] as const;
