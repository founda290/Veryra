import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Not found' };

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <span className="label">404</span>
      <h1 className="text-[length:var(--text-3xl)] font-semibold tracking-[-0.03em]">This page does not exist</h1>
      <p className="max-w-md text-md text-2">
        The route you requested is not part of Veyra, or the resource belongs to another identity and is invisible to you by design.
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Link href="/" className="btn btn-primary">
          Home
        </Link>
        <Link href="/dashboard" className="btn btn-secondary">
          Dashboard
        </Link>
        <Link href="/docs" className="btn btn-ghost">
          Documentation
        </Link>
      </div>
    </div>
  );
}
