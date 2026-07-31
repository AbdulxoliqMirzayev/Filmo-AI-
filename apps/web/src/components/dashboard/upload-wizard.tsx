'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ACCEPTED_VIDEO_EXTENSIONS,
  OPENAI_VOICE_PRESETS,
  checkLanguagePair,
  fileExtension,
  formatDuration,
  formatFileSize,
  sourceLanguages,
  targetLanguages,
} from '@filmo/shared';
import {
  Alert,
  Badge,
  Button,
  CapabilityBadge,
  Card,
  CardRaised,
  Checkbox,
  FieldError,
  Label,
  ProgressBar,
  Select,
} from '@filmo/ui';
import { ApiError, api, probeVideoInBrowser, uploadToStorage } from '@/lib/api';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';

/** Mirrors the server limits; the API re-checks everything with ffprobe. */
const MAX_DURATION_SECONDS = Number(
  process.env.NEXT_PUBLIC_MAX_VIDEO_DURATION_SECONDS ?? 300,
);
const MAX_UPLOAD_BYTES = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_BYTES ?? 500 * 1024 * 1024);

type Step = 'upload' | 'languages' | 'voices' | 'confirm';
const STEPS: Step[] = ['upload', 'languages', 'voices', 'confirm'];

export function UploadWizard({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const [sourceLanguage, setSourceLanguage] = useState<string>('auto');
  const [targetLanguage, setTargetLanguage] = useState<string>('en');
  const [defaultVoice, setDefaultVoice] = useState<string>('openai:marin');

  const [contentRights, setContentRights] = useState(false);
  const [aiDisclosure, setAiDisclosure] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [uploadRatio, setUploadRatio] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const sources = useMemo(() => sourceLanguages(), []);
  const targets = useMemo(() => targetLanguages(), []);

  const capability = useMemo(
    () => checkLanguagePair(sourceLanguage === 'auto' ? null : sourceLanguage, targetLanguage),
    [sourceLanguage, targetLanguage],
  );
  const isExperimental = capability.ok && capability.status === 'experimental';

  const selectFile = useCallback(
    async (candidate: File) => {
      setError(null);

      if (candidate.size > MAX_UPLOAD_BYTES) {
        setError(t.t('upload.errors.tooLarge', { size: formatFileSize(MAX_UPLOAD_BYTES, locale) }));
        return;
      }

      const extension = fileExtension(candidate.name);
      const extensionOk = (ACCEPTED_VIDEO_EXTENSIONS as readonly string[]).includes(extension);
      if (!extensionOk && !candidate.type.startsWith('video/')) {
        setError(t.t('upload.errors.unsupported'));
        return;
      }

      // Read the real duration in the browser so an over-length clip is caught
      // before the upload, not after it.
      try {
        const probe = await probeVideoInBrowser(candidate);
        if (probe.durationMs > MAX_DURATION_SECONDS * 1000) {
          setError(t.t('upload.errors.tooLong'));
          return;
        }
        setDurationMs(probe.durationMs);
      } catch {
        // A format the browser cannot decode may still be valid (e.g. some
        // .mkv). Let the server's ffprobe make the final call.
        setDurationMs(null);
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setFile(candidate);
      setPreviewUrl(URL.createObjectURL(candidate));
      setStep('languages');
    },
    [locale, previewUrl, t],
  );

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) void selectFile(dropped);
  };

  async function submit() {
    if (!file) return;
    setSubmitting(true);
    setError(null);

    try {
      const presigned = await api.presignUpload({
        filename: file.name,
        contentType: file.type || 'video/mp4',
        sizeBytes: file.size,
      });

      await uploadToStorage(presigned, file, setUploadRatio);

      const { projectId } = await api.createProject(
        {
          storageKey: presigned.storageKey,
          originalFilename: file.name,
          sizeBytes: file.size,
          sourceLanguage: sourceLanguage === 'auto' ? null : sourceLanguage,
          targetLanguage,
          ...(durationMs ? { clientDurationMs: durationMs } : {}),
          source: 'web',
          consent: { contentRights: true, aiDisclosure: true },
        },
        // Idempotency key: a double click or a retried request reuses the same
        // project instead of creating two.
        `${file.name}-${file.size}-${file.lastModified}`,
      );

      await api.startProject(projectId, {
        speakerVoices: { SPEAKER_00: defaultVoice },
      });

      router.push(localeHref(locale, `/dashboard/projects/${projectId}`));
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? t.t(`errors.${caught.code}`, toStringValues(caught.details))
          : t.t('upload.errors.generic'),
      );
      setSubmitting(false);
    }
  }

  const stepIndex = STEPS.indexOf(step);
  const consentGiven = contentRights && aiDisclosure;

  return (
    <div className="container-page max-w-3xl py-10 sm:py-14">
      <h1 className="text-heading-lg font-semibold text-ink-50">{t.t('wizard.title')}</h1>

      {/* Step indicator */}
      <ol className="mt-7 flex items-center gap-2" aria-label={t.t('wizard.title')}>
        {STEPS.map((name, index) => (
          <li key={name} className="flex flex-1 items-center gap-2">
            <div
              aria-current={index === stepIndex ? 'step' : undefined}
              className={[
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors',
                index < stepIndex ? 'bg-brand-500 text-white' : '',
                index === stepIndex ? 'bg-brand-gradient text-white shadow-glow' : '',
                index > stepIndex ? 'border border-ink-700 text-ink-500' : '',
              ].join(' ')}
            >
              {index + 1}
            </div>
            <span
              className={`hidden text-xs sm:block ${index <= stepIndex ? 'text-ink-200' : 'text-ink-600'}`}
            >
              {t.t(`wizard.steps.${name}`)}
            </span>
            {index < STEPS.length - 1 ? (
              <span
                aria-hidden="true"
                className={`h-px flex-1 ${index < stepIndex ? 'bg-brand-500' : 'bg-ink-800'}`}
              />
            ) : null}
          </li>
        ))}
      </ol>

      <div className="mt-8 space-y-6">
        {/* ------------------------------------------------------------- */}
        {/* Step 1 — file                                                  */}
        {/* ------------------------------------------------------------- */}
        {step === 'upload' ? (
          <CardRaised className="p-0">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={[
                'flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-16 text-center transition-colors',
                dragging ? 'border-brand-500 bg-brand-500/5' : 'border-ink-700 bg-transparent',
              ].join(' ')}
            >
              <svg
                viewBox="0 0 24 24"
                className="mb-5 h-11 w-11 text-ink-500"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M12 16V4m0 0L8 8m4-4l4 4" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3" strokeLinecap="round" />
              </svg>

              <p className="text-base font-medium text-ink-100">
                {dragging ? t.t('upload.dragActive') : t.t('upload.dropzone')}
              </p>
              <p className="mt-2 text-sm text-ink-500">{t.t('upload.formats')}</p>

              <Button className="mt-6" onClick={() => inputRef.current?.click()} type="button">
                {t.t('upload.browse')}
              </Button>

              <input
                ref={inputRef}
                type="file"
                accept="video/*"
                className="sr-only"
                data-testid="file-input"
                onChange={(event) => {
                  const chosen = event.target.files?.[0];
                  if (chosen) void selectFile(chosen);
                }}
              />

              <dl className="mt-7 flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-ink-500">
                <div>{t.t('upload.limitDuration')}</div>
                <div>{t.t('upload.limitSize', { size: formatFileSize(MAX_UPLOAD_BYTES, locale) })}</div>
              </dl>
            </div>
          </CardRaised>
        ) : null}

        {/* File summary + preview, shown from step 2 onwards */}
        {file && step !== 'upload' ? (
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink-100">{file.name}</p>
                <p className="mt-1 font-mono text-xs text-ink-500">
                  {formatFileSize(file.size, locale)}
                  {durationMs ? ` · ${formatDuration(durationMs)}` : ''}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => {
                  if (previewUrl) URL.revokeObjectURL(previewUrl);
                  setFile(null);
                  setPreviewUrl(null);
                  setDurationMs(null);
                  setStep('upload');
                }}
              >
                {t.t('upload.removeFile')}
              </Button>
            </div>

            {previewUrl ? (
              <video
                src={previewUrl}
                controls
                preload="metadata"
                aria-label={t.t('a11y.videoPlayer')}
                className="mt-4 aspect-video w-full rounded-2xl bg-black"
              />
            ) : null}
          </Card>
        ) : null}

        {/* ------------------------------------------------------------- */}
        {/* Step 2 — languages                                             */}
        {/* ------------------------------------------------------------- */}
        {step === 'languages' ? (
          <Card className="space-y-6">
            <div>
              <Label htmlFor="source-language">{t.t('wizard.sourceLanguage.title')}</Label>
              <Select
                id="source-language"
                value={sourceLanguage}
                onChange={(event) => setSourceLanguage(event.target.value)}
              >
                <option value="auto">{t.t('wizard.sourceLanguage.auto')}</option>
                {sources.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.nativeName}
                    {language.transcription === 'experimental' ? ' ⚠' : ''}
                  </option>
                ))}
              </Select>
              <p className="mt-2 text-xs text-ink-500">{t.t('wizard.sourceLanguage.autoHint')}</p>
            </div>

            <div>
              <Label htmlFor="target-language">{t.t('wizard.targetLanguage.title')}</Label>
              <Select
                id="target-language"
                data-testid="target-language"
                value={targetLanguage}
                onChange={(event) => setTargetLanguage(event.target.value)}
              >
                {targets.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.nativeName}
                    {language.tts === 'experimental' ? ' ⚠' : ''}
                  </option>
                ))}
              </Select>
              <p className="mt-2 text-xs text-ink-500">{t.t('wizard.targetLanguage.hint')}</p>
            </div>

            {/*
              Capability warning shown BEFORE the user commits, not after the
              result disappoints them.
            */}
            {isExperimental ? (
              <Alert tone="warn" title={t.t('languagesSection.status.experimental')}>
                {t.t('wizard.experimentalWarning')}
              </Alert>
            ) : null}

            <div className="flex justify-between gap-3">
              <Button variant="ghost" type="button" onClick={() => setStep('upload')}>
                {t.t('common.back')}
              </Button>
              <Button type="button" onClick={() => setStep('voices')}>
                {t.t('common.continue')}
              </Button>
            </div>
          </Card>
        ) : null}

        {/* ------------------------------------------------------------- */}
        {/* Step 3 — voices                                                */}
        {/* ------------------------------------------------------------- */}
        {step === 'voices' ? (
          <Card className="space-y-6">
            <div>
              <h2 className="text-sm font-semibold text-ink-50">{t.t('wizard.voices.title')}</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">
                {t.t('wizard.voices.hint')}
              </p>
            </div>

            <div>
              <Label htmlFor="default-voice">{t.t('wizard.voices.voice')}</Label>
              <Select
                id="default-voice"
                value={defaultVoice}
                onChange={(event) => setDefaultVoice(event.target.value)}
              >
                {OPENAI_VOICE_PRESETS.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.displayName} — {t.t(voice.description)}
                  </option>
                ))}
              </Select>
            </div>

            {/*
              This note is not decoration: we must be explicit that voice hints
              are perceptual, not a biometric claim about anybody.
            */}
            <Alert tone="info">{t.t('wizard.voices.note')}</Alert>

            <div className="flex justify-between gap-3">
              <Button variant="ghost" type="button" onClick={() => setStep('languages')}>
                {t.t('common.back')}
              </Button>
              <Button type="button" onClick={() => setStep('confirm')}>
                {t.t('common.continue')}
              </Button>
            </div>
          </Card>
        ) : null}

        {/* ------------------------------------------------------------- */}
        {/* Step 4 — consent + submit                                      */}
        {/* ------------------------------------------------------------- */}
        {step === 'confirm' ? (
          <Card className="space-y-6">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="neutral">
                {(sourceLanguage === 'auto'
                  ? t.t('wizard.sourceLanguage.auto')
                  : sourceLanguage.toUpperCase())}
              </Badge>
              <span aria-hidden="true" className="text-ink-500">
                →
              </span>
              <Badge tone="brand">{targetLanguage.toUpperCase()}</Badge>
              {capability.ok ? (
                <CapabilityBadge
                  status={capability.status}
                  label={t.t(`languagesSection.status.${capability.status}`)}
                />
              ) : null}
            </div>

            <fieldset className="space-y-4">
              <legend className="mb-3 text-sm font-semibold text-ink-50">
                {t.t('wizard.consent.title')}
              </legend>

              <Checkbox
                id="consent-rights"
                data-testid="consent-rights"
                checked={contentRights}
                onChange={(event) => setContentRights(event.target.checked)}
                label={t.t('wizard.consent.contentRights')}
              />
              <Checkbox
                id="consent-ai"
                data-testid="consent-ai"
                checked={aiDisclosure}
                onChange={(event) => setAiDisclosure(event.target.checked)}
                label={t.t('wizard.consent.aiDisclosure')}
              />

              {!consentGiven ? (
                <p className="text-xs text-ink-500">{t.t('wizard.consent.required')}</p>
              ) : null}
            </fieldset>

            {submitting ? (
              <div>
                <ProgressBar
                  value={Math.round(uploadRatio * 100)}
                  label={t.t('upload.uploading', { percent: `${Math.round(uploadRatio * 100)}%` })}
                />
                <p className="mt-2 text-xs text-ink-400">
                  {t.t('upload.uploading', { percent: `${Math.round(uploadRatio * 100)}%` })}
                </p>
              </div>
            ) : null}

            <FieldError>{error}</FieldError>

            <div className="flex justify-between gap-3">
              <Button
                variant="ghost"
                type="button"
                onClick={() => setStep('voices')}
                disabled={submitting}
              >
                {t.t('common.back')}
              </Button>
              <Button
                type="button"
                size="lg"
                data-testid="submit-dub"
                disabled={!consentGiven}
                loading={submitting}
                onClick={() => void submit()}
              >
                {t.t('wizard.submit')}
              </Button>
            </div>
          </Card>
        ) : null}

        {error && step === 'upload' ? <FieldError>{error}</FieldError> : null}
      </div>
    </div>
  );
}

function toStringValues(details: Record<string, unknown> | undefined): Record<string, string | number> {
  const output: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(details ?? {})) {
    if (typeof value === 'string' || typeof value === 'number') output[key] = value;
  }
  return output;
}
