import Link from 'next/link';
import './globals.css';

/**
 * Root 404 — reached only for paths outside any locale, so it deliberately
 * carries no translations (we do not know the user's language here).
 */
export default function RootNotFound() {
  return (
    <html lang="en" className="dark">
      <body className="flex min-h-screen items-center justify-center bg-ink-950 text-ink-100">
        <div className="px-6 text-center">
          <p className="font-mono text-6xl font-semibold text-gradient">404</p>
          <h1 className="mt-5 text-2xl font-semibold">Page not found</h1>
          <Link
            href="/"
            className="mt-8 inline-flex h-11 items-center rounded-xl bg-brand-gradient px-5 text-sm font-medium text-white"
          >
            Go home
          </Link>
        </div>
      </body>
    </html>
  );
}
