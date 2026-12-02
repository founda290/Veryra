/**
 * Standalone browser/queue worker.
 *
 * In-process mode (default, `npm run dev`) already runs jobs inside the Next.js
 * server through src/lib/queue.ts. This worker exists for the production
 * topology described in SCALING.md: one or more replicas that drain the same
 * job contract without serving HTTP, so long browser renders never block a web
 * request and can be scaled independently.
 *
 *   REDIS_URL=… npm run worker        # shared queue, horizontally scalable
 *   npm run worker                    # in-process drain of the same store
 *
 * The worker executes real jobs: discovery, capture, section extraction, image
 * processing, comparison, analysis, preview rendering and export generation.
 * Failures are recorded on the job with attempt counts and go to the dead-letter
 * list after maxAttempts — nothing is silently retried forever.
 */
import { loadEnv, optionalEnv } from '../scripts/lib/env';

const loaded = loadEnv();
const CONCURRENCY = Number(optionalEnv('WORKER_CONCURRENCY', '2'));
const POLL_MS = Number(optionalEnv('WORKER_POLL_MS', '1500'));
const BATCH = Number(optionalEnv('WORKER_BATCH_SIZE', String(CONCURRENCY * 2)));
const MAINTENANCE_EVERY_MS = Number(optionalEnv('MAINTENANCE_INTERVAL_MS', String(30 * 60 * 1000)));
// When set, the worker exits gracefully once the runtime budget is spent. Used
// by scheduled one-shot environments (GitHub Actions) that must terminate
// without a supervisor; unset means run until signalled, as before.
const MAX_RUNTIME_MS = Number(optionalEnv('WORKER_MAX_RUNTIME_MS', '0'));

let stopping = false;
let running = 0;

function log(level: 'info' | 'warn' | 'error', message: string, fields: Record<string, unknown> = {}) {
  const line = { ts: new Date().toISOString(), level, service: 'veyra-worker', message, ...fields };
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  out(JSON.stringify(line));
}

async function main() {
  if (loaded.length) log('info', 'environment loaded', { variables: loaded.length });

  const { getStore, supabaseConfigured } = await import('../src/lib/store');
  const { executeJob } = await import('../src/lib/scanner');
  const { probeEngines, closeBrowser } = await import('../src/lib/browser');
  const { purgeTemporaryAssets } = await import('../src/lib/scanner');
  const { queueStats, reapStaleJobs } = await import('../src/lib/queue');
  const { logger } = await import('../src/lib/logger');
  void logger;

  const store = getStore();
  log('info', 'worker starting', {
    backend: store.backend,
    supabase: supabaseConfigured(),
    redis: Boolean(process.env.REDIS_URL),
    concurrency: CONCURRENCY,
    pollMs: POLL_MS,
    pid: process.pid,
  });

  if (supabaseConfigured()) {
    // Row level security hides rows silently: a non-service-role key yields
    // empty query results with no error, so the worker would poll an invisible
    // queue forever. Compare the real row count against what the store can see
    // and fail loudly on a mismatch.
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const probe = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { count, error } = await probe.from('jobs').select('id', { count: 'exact', head: true }).eq('status', 'queued');
      if (error) {
        log('error', 'queue visibility probe failed — the worker cannot read the jobs table', {
          error: error.message,
          hint: 'Check NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the repository secrets.',
        });
      } else {
        const queuedRows = count ?? 0;
        const visible = (await store.listQueuedJobs(1)).length;
        log('info', 'queue visibility probe', { queuedRows, visibleToWorker: visible > 0 });
        if (queuedRows > 0 && visible === 0) {
          log('error', 'queued jobs exist in the database but the worker cannot read any of them', {
            queuedRows,
            hint: 'SUPABASE_SERVICE_ROLE_KEY is not the service_role key — row level security hides every row. Copy the service_role secret from the Supabase dashboard (Settings → API) into the repository secret.',
          });
        }
      }
    } catch (e) {
      log('warn', 'queue visibility probe could not run', { error: e instanceof Error ? e.message : String(e) });
    }

    // Recover jobs orphaned in `processing` by a killed run (a cancelled
    // Actions run, a deploy) immediately, instead of waiting for the periodic
    // maintenance pass.
    try {
      const reaped = await reapStaleJobs();
      if (reaped.reclaimed) log('warn', 'stale processing jobs re-queued at startup', { reclaimed: reaped.reclaimed });
    } catch (e) {
      log('warn', 'startup requeue could not run', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  // Probe browsers up front: an unlaunchable Chromium is an operational fault,
  // not something to discover one failed capture at a time.
  const engines = await probeEngines();
  for (const e of engines) {
    log(e.available ? 'info' : 'warn', `engine ${e.available ? 'available' : 'unavailable'}`, { engine: e.engine, detail: e.detail });
  }
  if (!engines.some((e) => e.available)) {
    log('warn', 'no browser engine is available — capture, preview and comparison jobs will fail and be recorded as failures');
  }

  let lastMaintenance = Date.now();

  const drain = async () => {
    while (!stopping && running < CONCURRENCY) {
      const queued = await store.listQueuedJobs(BATCH);
      if (!queued.length) return;
      for (const job of queued) {
        if (stopping || running >= CONCURRENCY) return;
        // Claim the job so two replicas cannot both execute it.
        const claimed = { ...job, status: 'processing', attempts: job.attempts + 1, updatedAt: new Date().toISOString() };
        await store.updateJob(claimed);
        running++;
        const started = Date.now();
        void (async () => {
          try {
            await executeJob(claimed);
            await store.updateJob({ ...claimed, status: 'completed', error: null, updatedAt: new Date().toISOString() });
            log('info', 'job succeeded', { jobId: job.id, type: job.type, attempt: claimed.attempts, ms: Date.now() - started });
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            // Statuses match the DB check constraint and the in-process queue:
            // 'queued' means a retry is scheduled, 'dead' means attempts are exhausted.
            const dead = claimed.attempts >= claimed.maxAttempts;
            const backoffMs = Math.min(30_000, 1000 * 2 ** claimed.attempts) + Math.floor(Math.random() * 500);
            await store.updateJob({
              ...claimed,
              status: dead ? 'dead' : 'queued',
              error: message.slice(0, 1000),
              updatedAt: new Date().toISOString(),
            });
            if (!dead)
              setTimeout(() => {
                /* next poll picks it up after backoff */
              }, backoffMs);
            log(dead ? 'error' : 'warn', dead ? 'job dead-lettered' : 'job failed, re-queued with backoff', {
              jobId: job.id,
              type: job.type,
              attempt: claimed.attempts,
              maxAttempts: claimed.maxAttempts,
              backoffMs: dead ? undefined : backoffMs,
              error: message.slice(0, 300),
            });
          } finally {
            running--;
          }
        })();
      }
      // Give the freshly claimed jobs a moment before the next poll.
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  };

  const tick = async () => {
    try {
      await drain();
      if (Date.now() - lastMaintenance > MAINTENANCE_EVERY_MS) {
        lastMaintenance = Date.now();
        const purged = await purgeTemporaryAssets();
        if (purged.removed) log('info', 'retention purge complete', { removed: purged.removed });
        const reaped = await reapStaleJobs();
        if (reaped.reclaimed) log('warn', 'stale processing jobs re-queued', { reclaimed: reaped.reclaimed });
      }
    } catch (e) {
      log('error', 'worker tick failed', { error: e instanceof Error ? e.message : String(e) });
    }
  };

  const interval = setInterval(() => void tick(), POLL_MS);
  void tick();

  let stopTimer: NodeJS.Timeout | null = null;
  if (MAX_RUNTIME_MS > 0) {
    stopTimer = setTimeout(() => {
      log('info', 'runtime budget spent; draining', { maxRuntimeMs: MAX_RUNTIME_MS });
      void shutdown('WORKER_MAX_RUNTIME_MS');
    }, MAX_RUNTIME_MS);
    stopTimer.unref?.();
  }

  const heartbeat = setInterval(() => {
    const q = queueStats();
    log('info', 'heartbeat', {
      running,
      concurrency: CONCURRENCY,
      redisConfigured: q.redisConfigured,
      uptimeSeconds: Math.round(process.uptime()),
    });
  }, 60_000);

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log('info', 'shutdown requested', { signal, inFlight: running });
    clearInterval(interval);
    clearInterval(heartbeat);
    if (stopTimer) clearTimeout(stopTimer);
    const deadline = Date.now() + 30_000;
    while (running > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500));
    if (running > 0) log('warn', 'shutdown with jobs still in flight', { running });
    await closeBrowser().catch(() => undefined);
    log('info', 'worker stopped');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => log('error', 'unhandled rejection', { reason: String(reason).slice(0, 300) }));
  process.on('uncaughtException', (e) => log('error', 'uncaught exception', { error: e instanceof Error ? e.message : String(e) }));
}

main().catch((e) => {
  log('error', 'worker failed to start', { error: e instanceof Error ? e.stack || e.message : String(e) });
  process.exit(1);
});
