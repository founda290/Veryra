// Job queue.
// Production: Redis + BullMQ (see SCALING.md §9, workers/browser-worker.ts).
// Default: in-process queue with the same job contract — concurrency-limited,
// retry with exponential backoff + jitter, idempotency keys, dead-letter state.
// The in-process queue is real (jobs execute asynchronously); it is not a mock.
import { getStore, uid, nowIso } from './store';
import { logger } from './logger';
import { browserPossibleOnHost, isServerless } from './runtime';
import { dispatchBrowserWorker } from './worker-dispatch';
import type { JobRecord } from './types';

export type JobType =
  | 'scan-discovery'
  | 'page-capture'
  | 'section-extraction'
  | 'image-processing'
  | 'visual-comparison'
  | 'ai-analysis'
  | 'design-preview'
  | 'export-generation';

const MAX_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY || 2);

/**
 * Job types that need a real browser. On a host without one (serverless) these
 * are left queued for an external worker instead of being attempted and
 * dead-lettered with the same no-browser error on every attempt.
 */
export const BROWSER_JOB_TYPES: ReadonlySet<string> = new Set<string>([
  'page-capture',
  'design-preview',
] as const satisfies readonly JobType[]);
// Retry backoff is exponential from RETRY_BASE_MS, capped at RETRY_MAX_MS, plus
// jitter so a burst of failures does not retry in lockstep. Both are tunable so
// an operator (or a test run) can shorten the ladder.
const RETRY_BASE_MS = Number(process.env.QUEUE_RETRY_BASE_MS || 1000);
const RETRY_MAX_MS = Number(process.env.QUEUE_RETRY_MAX_MS || 30_000);
let running = 0;
const waiters: (() => void)[] = [];

/**
 * Jobs start in the background (`enqueueJob` returns as soon as the row is
 * queued), so the process needs a way to know when that work has settled.
 * Every background execution — including a scheduled retry — is registered
 * here; `waitForQueueIdle()` awaits the registry and `queueStats()` reports it.
 */
const inFlight = new Set<Promise<void>>();

function track(p: Promise<void>): void {
  inFlight.add(p);
  void p.then(
    () => inFlight.delete(p),
    () => inFlight.delete(p),
  );
}

/**
 * Resolves once no background job (and no pending retry timer) is running.
 * Returns false if `timeoutMs` elapsed first, so callers can decide whether to
 * log, drain harder, or exit non-zero instead of hanging.
 */
export async function waitForQueueIdle(timeoutMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (inFlight.size > 0) {
    if (Date.now() >= deadline) {
      logger.warn('queue', 'waitForQueueIdle timed out', { stillRunning: inFlight.size, timeoutMs });
      return false;
    }
    await Promise.race([Promise.allSettled([...inFlight]), new Promise((resolve) => setTimeout(resolve, 25))]);
  }
  return true;
}

export async function enqueueJob(input: {
  type: JobType;
  ownerId: string;
  projectId: string;
  scanId?: string | null;
  payload: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
  idempotencyKey?: string;
}): Promise<JobRecord> {
  const store = getStore();
  const key = input.idempotencyKey ?? uid();

  // Idempotency: the same logical job is never queued twice. The database
  // enforces a unique key, so without this check a duplicate request would
  // surface as a constraint violation instead of a no-op.
  if (input.idempotencyKey) {
    const existing = await store.findJobByIdempotencyKey(input.idempotencyKey);
    if (existing) {
      if (existing.status === 'queued' || existing.status === 'processing') {
        logger.info('queue', 'duplicate job ignored (already in flight)', { jobId: existing.id, type: existing.type, key });
        return existing;
      }
      if (existing.status === 'completed') {
        logger.info('queue', 'duplicate job ignored (already completed)', { jobId: existing.id, type: existing.type, key });
        return existing;
      }
      // failed / dead → retry the same logical job rather than creating a twin.
      const retry: JobRecord = {
        ...existing,
        status: 'queued',
        attempts: 0,
        error: null,
        payload: input.payload,
        priority: input.priority ?? existing.priority,
        maxAttempts: input.maxAttempts ?? existing.maxAttempts,
        updatedAt: nowIso(),
      };
      await store.updateJob(retry);
      logger.info('queue', 'dead/failed job re-queued', { jobId: retry.id, type: retry.type, key, previousStatus: existing.status });
      track(runJob(retry.id));
      return retry;
    }
  }

  const job: JobRecord = {
    id: uid(),
    type: input.type,
    ownerId: input.ownerId,
    projectId: input.projectId,
    scanId: input.scanId ?? null,
    priority: input.priority ?? 5,
    attempts: 0,
    maxAttempts: input.maxAttempts ?? 3,
    status: 'queued',
    idempotencyKey: key,
    payload: input.payload,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    error: null,
  };
  await store.addJob(job);
  logger.info('queue', 'job enqueued', { jobId: job.id, type: job.type });
  if (isServerless()) {
    // A serverless web tier never executes jobs: the function freezes when the
    // response is sent, killing in-process work mid-flight (a scan froze in
    // `discovering` exactly this way, and a dispatch fetch never completed).
    // Every job stays queued for the external worker — the GitHub Actions
    // runner drains the whole queue, all types — and every enqueue nudges it
    // with a workflow_dispatch (the built-in cooldown throttles a large
    // fan-out to one dispatch per window). Best-effort by contract: a failed
    // nudge never fails the enqueue.
    logger.info('queue', 'job left queued for the external worker', { jobId: job.id, type: job.type });
    nudgeExternalWorker(`job-enqueued:${input.type}`);
    return job;
  }
  track(runJob(job.id));
  if (BROWSER_JOB_TYPES.has(input.type) && !browserPossibleOnHost()) {
    // A long-lived host without a browser (a VM without Chromium): the job
    // stays queued for an external worker; nudge it best-effort.
    void dispatchBrowserWorker(`job-enqueued:${input.type}`).catch(() => undefined);
  }
  return job;
}

/**
 * Nudge the external worker after the response has been sent. A bare floating
 * promise is frozen together with the serverless function, so `after()` runs
 * the dispatch post-response while keeping the function alive until it
 * settles; outside a request scope (tests, the standalone worker) `after()`
 * throws and the plain floating promise remains.
 */
function nudgeExternalWorker(reason: string): void {
  void (async () => {
    const { after } = await import('next/server');
    after(() => dispatchBrowserWorker(reason).catch(() => undefined));
  })().catch(() => {
    void dispatchBrowserWorker(reason).catch(() => undefined);
  });
}

async function acquire(): Promise<void> {
  if (running < MAX_CONCURRENCY) {
    running++;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  running++;
}
function release() {
  running--;
  const next = waiters.shift();
  if (next) next();
}

/**
 * Executes one job. `runJob` never rejects: it is started in the background by
 * `enqueueJob` and by the worker's retry timer, so a throw here would surface
 * as an unhandled rejection and take the process down. Persistence failures on
 * the error path are logged and swallowed for the same reason.
 */
export async function runJob(jobId: string): Promise<void> {
  const store = getStore();
  let job: JobRecord | null = null;
  try {
    job = await store.getJob(jobId);
  } catch (e) {
    logger.error('queue', 'could not read job', { jobId, error: e instanceof Error ? e.message : String(e) });
    return;
  }
  if (!job || job.status === 'completed' || job.status === 'dead') return;
  if (BROWSER_JOB_TYPES.has(job.type) && !browserPossibleOnHost()) {
    logger.info('queue', 'browser job left queued for an external worker', { jobId: job.id, type: job.type });
    return;
  }
  await acquire();
  try {
    job.status = 'processing';
    job.attempts++;
    job.updatedAt = nowIso();
    await store.updateJob(job);
    // Lazy import to avoid cycles.
    const { executeJob } = await import('./scanner');
    await executeJob(job);
    job.status = 'completed';
    job.error = null;
    job.updatedAt = nowIso();
    await store.updateJob(job);
    logger.info('queue', 'job completed', { jobId: job.id, type: job.type, attempts: job.attempts });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    job.error = msg;
    job.updatedAt = nowIso();
    if (job.attempts < job.maxAttempts) {
      job.status = 'queued';
      const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** job.attempts) + Math.floor(Math.random() * Math.min(500, RETRY_BASE_MS));
      try {
        await store.updateJob(job);
      } catch (writeError) {
        logger.error('queue', 'could not persist retry state', {
          jobId: job.id,
          error: writeError instanceof Error ? writeError.message : String(writeError),
        });
      }
      logger.warn('queue', 'job retry scheduled', { jobId: job.id, attempts: job.attempts, backoffMs: backoff });
      const target = job.id;
      track(
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            void runJob(target).then(resolve, resolve);
          }, backoff);
          timer.unref?.();
        }),
      );
    } else {
      job.status = 'dead';
      try {
        await store.updateJob(job);
      } catch (writeError) {
        logger.error('queue', 'could not persist dead-letter state', {
          jobId: job.id,
          error: writeError instanceof Error ? writeError.message : String(writeError),
        });
      }
      logger.error('queue', 'job dead-lettered', { jobId: job.id, type: job.type, error: msg });
    }
  } finally {
    release();
  }
}

/**
 * Re-queue jobs stuck in `processing` past JOB_STALE_MS. A worker that crashes
 * (or a serverless instance that is recycled mid-capture) never writes a
 * terminal state, so without a reaper the job would stay `processing` forever:
 * invisible to `listQueuedJobs` and never retried. Attempts are preserved —
 * the stale run already consumed one — and a re-queued job that exhausts its
 * remaining attempts dead-letters as usual. Returns the number of jobs
 * reclaimed so callers (worker maintenance, the maintenance route) can log it.
 */
export async function reapStaleJobs(): Promise<{ reclaimed: number }> {
  const staleMs = Number(process.env.JOB_STALE_MS || 15 * 60 * 1000);
  if (staleMs <= 0) return { reclaimed: 0 };
  const store = getStore();
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  const stale = await store.listStaleProcessingJobs(cutoff, 100);
  let reclaimed = 0;
  for (const job of stale) {
    const stuckForMs = Date.now() - new Date(job.updatedAt).getTime();
    if (job.attempts >= job.maxAttempts) {
      await store.updateJob({
        ...job,
        status: 'dead',
        error: `reclaimed after being stale in processing for ${Math.round(stuckForMs / 1000)}s; attempt budget exhausted`,
        updatedAt: nowIso(),
      });
      logger.error('queue', 'stale job dead-lettered', { jobId: job.id, type: job.type, attempts: job.attempts });
      continue;
    }
    await store.updateJob({
      ...job,
      status: 'queued',
      error: `reclaimed after being stale in processing for ${Math.round(stuckForMs / 1000)}s`,
      updatedAt: nowIso(),
    });
    reclaimed++;
    logger.warn('queue', 'stale processing job re-queued', {
      jobId: job.id,
      type: job.type,
      attempts: job.attempts,
      stuckForMs,
    });
  }
  return { reclaimed };
}

export function queueStats() {
  return {
    maxConcurrency: MAX_CONCURRENCY,
    running,
    waiting: waiters.length,
    inFlight: inFlight.size,
    redisConfigured: Boolean(process.env.REDIS_URL),
  };
}
