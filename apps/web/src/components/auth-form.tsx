'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, CardRaised, FieldError, Input, Label } from '@filmo/ui';
import { ApiError, api } from '@/lib/api';
import { createTranslator, localeHref, type UiLocale } from '@/lib/i18n';

export function AuthForm({ locale, mode }: { locale: UiLocale; mode: 'sign-in' | 'sign-up' }) {
  const t = createTranslator(locale);
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isSignUp = mode === 'sign-up';
  const prefix = isSignUp ? 'auth.signUp' : 'auth.signIn';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (isSignUp) {
        await api.signUp({ email, password, name: name || undefined, locale });
      } else {
        await api.signIn({ email, password });
      }
      router.push(localeHref(locale, '/dashboard'));
      router.refresh();
    } catch (caught) {
      // Map the API's stable error code onto a localised message; never show a
      // raw server string to the user.
      if (caught instanceof ApiError) {
        if (caught.code === 'UNAUTHORIZED') setError(t.t('auth.errors.invalidCredentials'));
        else if (caught.code === 'VALIDATION_ERROR' && isSignUp)
          setError(t.t('auth.errors.emailTaken'));
        else setError(t.t('auth.errors.generic'));
      } else {
        setError(t.t('auth.errors.generic'));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container-page flex min-h-[70vh] items-center justify-center py-16">
      <CardRaised className="w-full max-w-md p-7 sm:p-9">
        <h1 className="text-heading font-semibold text-ink-50">{t.t(`${prefix}.title`)}</h1>
        <p className="mt-2 text-sm text-ink-400">{t.t(`${prefix}.subtitle`)}</p>

        <form onSubmit={onSubmit} className="mt-7 space-y-5" noValidate>
          {isSignUp ? (
            <div>
              <Label htmlFor="name">
                {t.t('auth.fields.name')}{' '}
                <span className="text-ink-500">({t.t('common.optional')})</span>
              </Label>
              <Input
                id="name"
                name="name"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          ) : null}

          <div>
            <Label htmlFor="email">{t.t('auth.fields.email')}</Label>
            <Input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={error ? true : undefined}
            />
          </div>

          <div>
            <Label htmlFor="password">{t.t('auth.fields.password')}</Label>
            <Input
              id="password"
              name="password"
              type="password"
              required
              minLength={isSignUp ? 8 : undefined}
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby={isSignUp ? 'password-hint' : undefined}
              aria-invalid={error ? true : undefined}
            />
            {isSignUp ? (
              <p id="password-hint" className="mt-2 text-xs text-ink-500">
                {t.t('auth.fields.passwordHint')}
              </p>
            ) : null}
          </div>

          <FieldError>{error}</FieldError>

          <Button type="submit" size="lg" fullWidth loading={loading}>
            {t.t(`${prefix}.submit`)}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-ink-400">
          {isSignUp ? t.t('auth.signUp.haveAccount') : t.t('auth.signIn.noAccount')}{' '}
          <Link
            href={localeHref(locale, isSignUp ? '/sign-in' : '/sign-up')}
            className="font-medium text-brand-300 hover:text-brand-200"
          >
            {isSignUp ? t.t('auth.signUp.signInInstead') : t.t('auth.signIn.createOne')}
          </Link>
        </p>
      </CardRaised>
    </div>
  );
}
