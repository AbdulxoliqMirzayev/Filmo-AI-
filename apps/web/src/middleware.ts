import { NextResponse, type NextRequest } from 'next/server';

/**
 * Locale routing.
 *
 * Every page lives under `/[locale]/...`. A request without a locale prefix is
 * redirected to the best match, chosen in this order:
 *
 *   1. the `filmo_locale` cookie (an explicit past choice — always wins),
 *   2. the browser's `Accept-Language`,
 *   3. Uzbek, the product default.
 *
 * Keeping this in middleware means the locale is resolved before any React
 * renders, so there is no flash of the wrong language.
 */

const LOCALES = ['uz', 'ru', 'en'] as const;
type Locale = (typeof LOCALES)[number];
const DEFAULT_LOCALE: Locale = 'uz';
const LOCALE_COOKIE = 'filmo_locale';

export const config = {
  // Skip Next internals, the API proxy and anything that looks like a file.
  matcher: ['/((?!_next|api|favicon|.*\\..*).*)'],
};

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  const hasLocale = LOCALES.some(
    (locale) => pathname === `/${locale}` || pathname.startsWith(`/${locale}/`),
  );

  if (hasLocale) {
    const current = pathname.split('/')[1] as Locale;
    const response = NextResponse.next();
    // Remember the locale the user actually browsed, so a later bare URL keeps
    // them in the same language.
    if (request.cookies.get(LOCALE_COOKIE)?.value !== current) {
      response.cookies.set(LOCALE_COOKIE, current, {
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
        sameSite: 'lax',
      });
    }
    return response;
  }

  const locale = resolveLocale(request);
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === '/' ? '' : pathname}`;
  return NextResponse.redirect(url);
}

function resolveLocale(request: NextRequest): Locale {
  const cookie = request.cookies.get(LOCALE_COOKIE)?.value;
  if (isLocale(cookie)) return cookie;

  const header = request.headers.get('accept-language');
  if (header) {
    const tags = header
      .split(',')
      .map((part) => {
        const [tag = '', q = 'q=1'] = part.trim().split(';');
        return { tag: tag.trim().toLowerCase(), q: Number.parseFloat(q.replace('q=', '')) || 0 };
      })
      .sort((a, b) => b.q - a.q);

    for (const { tag } of tags) {
      const base = tag.split('-')[0];
      if (isLocale(base)) return base;
      // Russian is the practical lingua franca for these neighbours.
      if (base === 'kk' || base === 'ky' || base === 'tg') return 'ru';
    }
  }

  return DEFAULT_LOCALE;
}

function isLocale(value: string | undefined): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}
