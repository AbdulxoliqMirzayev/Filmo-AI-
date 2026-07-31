import Link from 'next/link';
import { Button } from '@filmo/ui';

export default function NotFound() {
  return (
    <div className="container-page flex min-h-[60vh] flex-col items-center justify-center text-center">
      <p className="font-mono text-6xl font-semibold text-gradient">404</p>
      <h1 className="mt-5 text-heading font-semibold text-ink-50">Page not found</h1>
      <p className="mt-3 max-w-sm text-sm text-ink-400">
        The page you are looking for does not exist or has moved.
      </p>
      <Link href="/" className="mt-8">
        <Button>Go home</Button>
      </Link>
    </div>
  );
}
