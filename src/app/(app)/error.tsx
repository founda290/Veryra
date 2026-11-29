'use client';

import { useEffect } from 'react';
import Link from 'next/link';

/**
 * Workspace error boundary. Digest is shown so a report can be matched against
 * server logs — Veyra never renders a stack trace to the browser.
 */
export default function WorkspaceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // The server already logged this; keep the client record for supportability.
    console.error('workspace error', error.digest ?? error.message);
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-16 text-center">
      <span className="label">Something broke</span>
      <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em]">This workspace view failed to render</h1>
      <p className="text-md text-2">
        Your data is unaffected — scans, captures and variations are persisted by background jobs, not by this view.
        {error.digest ? (
          <>
            {' '}
            Report reference: <span className="mono">{error.digest}</span>
          </>
        ) : null}
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try again
        </button>
        <Link href="/dashboard" className="btn btn-secondary">
          Back to dashboard
        </Link>
        <Link href="/docs/testing" className="btn btn-ghost">
          Testing & diagnostics
        </Link>
      </div>
    </div>
  );
}
