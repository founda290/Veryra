// Host/runtime facts the app needs in order to behave honestly on different
// deployments.
//
// A serverless host (Vercel) differs from a container or VM in two ways that
// change what Veyra can promise:
//   1. The filesystem is read-only except `/tmp`, and `/tmp` belongs to one
//      instance and is wiped between invocations — so the file store and the
//      object store are *ephemeral* there.
//   2. There is no long-running process and no browser runtime, so captures
//      cannot be executed by the web tier at all.
// Neither is hidden: `persistenceWarnings()` and `NO_BROWSER_MESSAGE` are
// surfaced through `/api/health`, `/api/meta` and the dashboard banner.
import path from 'node:path';

/** True when running on Vercel (build or runtime). */
export function isVercel(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

/**
 * True when the process is short-lived and cannot rely on local disk.
 * `VEYRA_SERVERLESS=1` forces the same behaviour on any other platform
 * (Lambda, Cloud Run, Azure Functions) without a platform-specific check.
 */
export function isServerless(): boolean {
  return isVercel() || process.env.VEYRA_SERVERLESS === '1';
}

/**
 * The directory this process may write to. `process.cwd()` is read-only on a
 * serverless host, so the default moves to `/tmp/veyra`; `VEYRA_WRITABLE_DIR`
 * overrides it (a mounted volume on a container, a real disk on a VM).
 */
export function writableDir(): string {
  const override = process.env.VEYRA_WRITABLE_DIR;
  if (override) return override;
  return isServerless() ? path.join('/tmp', 'veyra') : path.join(process.cwd(), '.data');
}

/**
 * Whether this host can plausibly run a browser at all. Not a probe — the
 * authoritative per-engine availability check is `probeEngines()` in
 * browser.ts. Serverless hosts cannot run one; the queue uses this to leave
 * browser jobs queued for an external worker instead of burning attempts.
 */
export function browserPossibleOnHost(): boolean {
  return !isServerless();
}

export const NO_BROWSER_MESSAGE =
  'Capture is unavailable on this host: serverless functions cannot run a browser. ' +
  'Set GITHUB_WORKER_TOKEN to have the app dispatch the GitHub Actions browser worker automatically ' +
  '(or run workers/browser-worker.ts on a VM against the same database) — captures execute there and results appear here.';

/**
 * Warnings that must reach operators and users rather than staying in a doc:
 * ephemeral persistence is the one that silently loses data.
 */
export function persistenceWarnings(opts: { storeBackend: 'postgres' | 'file'; objectStoreRemote: boolean }): string[] {
  const warnings: string[] = [];
  if (!isServerless()) return warnings;
  if (opts.storeBackend === 'file') {
    warnings.push(
      `Persistence is ephemeral on this host: the file store lives in ${writableDir()} inside /tmp, which is per-instance and wiped between invocations. Configure Supabase (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) for durable data.`,
    );
  }
  if (!opts.objectStoreRemote) {
    warnings.push(
      `Captures, previews and exports are written to local disk (${writableDir()}) and are lost when this instance is recycled. A remote object store (S3/R2/Supabase Storage) is required for multi-instance deployments — see ROADMAP.md item 5.`,
    );
  }
  warnings.push(NO_BROWSER_MESSAGE);
  return warnings;
}

/**
 * Shape reported by /api/health and /api/meta so callers can branch on it.
 * `objectStoreRemote` comes from `storageInfo()` in lib/storage.ts — runtime.ts
 * must not import it (storage.ts imports this module), so the caller passes it.
 */
export function hostInfo(storeBackend: 'postgres' | 'file', objectStoreRemote = false) {
  const serverless = isServerless();
  return {
    platform: isVercel() ? 'vercel' : serverless ? 'serverless' : 'node',
    writableDir: writableDir(),
    // Artefacts are ephemeral on a serverless host only while they go to local
    // disk; a configured remote object store (Supabase Storage bucket) makes
    // them durable, so `objectStoreRemote` clears this. The database is
    // ephemeral too unless Supabase/Postgres is configured.
    ephemeralArtefacts: serverless && !objectStoreRemote,
    ephemeralDatabase: serverless && storeBackend === 'file',
    // Not a probe: whether this host can run a browser at all. The
    // authoritative availability check is `probeEngines()` in browser.ts, which
    // reports a real reason per engine (this sandbox, for example, is not
    // serverless and still cannot launch Chromium).
    browserPossibleOnHost: browserPossibleOnHost(),
    warnings: persistenceWarnings({ storeBackend, objectStoreRemote }),
  };
}
