'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { UI_LOCALES, targetLanguages } from '@filmo/shared';
import { Alert, Button, Card, Input, Label, Select, Skeleton } from '@filmo/ui';
import { ApiError, api, type SessionUser } from '@/lib/api';
import { LOCALE_LABELS, createTranslator, switchLocalePath, type UiLocale } from '@/lib/i18n';

export function SettingsView({ locale }: { locale: UiLocale }) {
  const t = createTranslator(locale);
  const router = useRouter();

  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState('');
  const [uiLocale, setUiLocale] = useState<UiLocale>(locale);
  const [defaultTarget, setDefaultTarget] = useState<string>('en');
  const [confirmWord, setConfirmWord] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const result = await api.me();
        setUser(result.user);
        setName(result.user.name ?? '');
        setUiLocale((result.user.locale as UiLocale) ?? locale);
        setDefaultTarget(result.user.defaultTargetLanguage ?? 'en');
      } catch (caught) {
        setError(
          caught instanceof ApiError && caught.code === 'UNAUTHORIZED'
            ? t.t('errors.UNAUTHORIZED')
            : t.t('errors.INTERNAL_ERROR'),
        );
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await api.updateProfile({ name, locale: uiLocale, defaultTargetLanguage: defaultTarget });
      setSaved(true);
      // Changing the interface language must actually move the user there.
      if (uiLocale !== locale) {
        router.push(switchLocalePath(window.location.pathname, uiLocale));
        router.refresh();
      }
    } catch {
      setError(t.t('errors.INTERNAL_ERROR'));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      router.push(`/${locale}`);
      router.refresh();
    } catch {
      setError(t.t('errors.INTERNAL_ERROR'));
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="container-page max-w-2xl space-y-4 py-14">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const confirmTarget = t.t('privacy.deleteData.confirmWord');

  return (
    <div className="container-page max-w-2xl py-10 sm:py-14">
      <h1 className="text-heading-lg font-semibold text-ink-50">{t.t('dashboard.settings.title')}</h1>

      {error ? (
        <Alert tone="danger" className="mt-6">
          {error}
        </Alert>
      ) : null}
      {saved ? (
        <Alert tone="success" className="mt-6">
          {t.t('dashboard.settings.saved')}
        </Alert>
      ) : null}

      <Card className="mt-8 space-y-6">
        <div>
          <Label htmlFor="settings-name">{t.t('auth.fields.name')}</Label>
          <Input id="settings-name" value={name} onChange={(event) => setName(event.target.value)} />
        </div>

        <div>
          <Label htmlFor="settings-email">{t.t('auth.fields.email')}</Label>
          <Input id="settings-email" value={user?.email ?? ''} readOnly disabled />
        </div>

        <div>
          <Label htmlFor="settings-locale">{t.t('dashboard.settings.interfaceLanguage')}</Label>
          <Select
            id="settings-locale"
            value={uiLocale}
            onChange={(event) => setUiLocale(event.target.value as UiLocale)}
          >
            {UI_LOCALES.map((value) => (
              <option key={value} value={value}>
                {LOCALE_LABELS[value].flag} {LOCALE_LABELS[value].label}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <Label htmlFor="settings-target">
            {t.t('dashboard.settings.defaultTargetLanguage')}
          </Label>
          <Select
            id="settings-target"
            value={defaultTarget}
            onChange={(event) => setDefaultTarget(event.target.value)}
          >
            {targetLanguages().map((language) => (
              <option key={language.code} value={language.code}>
                {language.nativeName}
                {language.tts === 'experimental' ? ' ⚠' : ''}
              </option>
            ))}
          </Select>
        </div>

        <Button loading={busy} onClick={() => void save()}>
          {t.t('common.save')}
        </Button>
      </Card>

      <Card className="mt-6 border-danger-500/30" id="delete">
        <h2 className="text-sm font-semibold text-danger-400">
          {t.t('dashboard.settings.dangerZone')}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-400">
          {t.t('dashboard.settings.deleteAccountHint')}
        </p>

        <div className="mt-5">
          <Label htmlFor="delete-confirm">{t.t('privacy.deleteData.confirmLabel')}</Label>
          <Input
            id="delete-confirm"
            value={confirmWord}
            onChange={(event) => setConfirmWord(event.target.value)}
            autoComplete="off"
          />
        </div>

        <Button
          variant="danger"
          className="mt-4"
          loading={busy}
          // Typing the word is a deliberate friction point: this is
          // irreversible and deletes every file.
          disabled={confirmWord.trim() !== confirmTarget}
          onClick={() => void deleteAccount()}
        >
          {t.t('privacy.deleteData.submit')}
        </Button>
      </Card>
    </div>
  );
}
