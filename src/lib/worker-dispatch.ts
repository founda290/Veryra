// Auto-dispatch of the GitHub Actions browser worker.
//
// The web tier can be deployed anywhere (Vercel included), but serverless
// functions cannot run a browser. The standalone worker
// (`workers/browser-worker.ts`, dispatched by `.github/workflows/worker.yml`)
// drains the same job queue from any host that can run one. This module lets
// the web app trigger that drain itself: when a browser-dependent job is
// enqueued and `GITHUB_WORKER_TOKEN` is configured, a `workflow_dispatch` event
// starts the worker run without anyone reaching for the gh CLI.
//
// Credentials and limits:
//   • `GITHUB_WORKER_TOKEN` — a fine-grained PAT (or classic token) with
//     `actions:write` on the repository. Never logged.
//   • `GITHUB_WORKER_REPO` — `owner/repo`; defaults to the Vercel deployment's
//     own repository when those variables are present.
//   • `GITHUB_WORKER_REF` — branch the workflow file lives on (default `main`).
//   • `GITHUB_WORKER_COOLDOWN_MS` — minimum interval between dispatches
//     (default 2 min). A scan fans out into many capture jobs; without a
//     cooldown every enqueue would hit the dispatch API, which is rate-limited.
//
// Dispatch is best-effort by contract: it never throws and never blocks a scan
// beyond its 5 s timeout, because a failed dispatch must not fail the enqueue —
// the queue is durable and a later enqueue (or a manual run) retries the work.
import { logger } from './logger';

export interface WorkerDispatchInfo {
  configured: boolean;
  repo: string;
  ref: string;
  workflow: string;
  detail: string;
}

const DEFAULT_WORKFLOW = 'worker.yml';
const DEFAULT_COOLDOWN_MS = 300_000;
const DISPATCH_TIMEOUT_MS = 5_000;

export function workerDispatchInfo(): WorkerDispatchInfo {
  const token = (process.env.GITHUB_WORKER_TOKEN || '').trim();
  const vercelRepo =
    process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
      ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
      : '';
  const repo = (process.env.GITHUB_WORKER_REPO || vercelRepo).trim();
  const ref = (process.env.GITHUB_WORKER_REF || 'main').trim() || 'main';
  const workflow = (process.env.GITHUB_WORKER_WORKFLOW || DEFAULT_WORKFLOW).trim() || DEFAULT_WORKFLOW;
  const configured = Boolean(token && repo);
  return {
    configured,
    repo,
    ref,
    workflow,
    detail: configured ? `repo=${repo} ref=${ref} workflow=${workflow}` : 'not configured (set GITHUB_WORKER_TOKEN)',
  };
}

let lastDispatchAt = 0;

/** Reset the cooldown memo (tests). */
export function resetWorkerDispatch(): void {
  lastDispatchAt = 0;
}

export type DispatchResult = { dispatched: true } | { dispatched: false; reason: 'not-configured' | 'cooldown' | 'error'; detail?: string };

/**
 * Fire a `workflow_dispatch` for the browser worker. Best-effort: resolves with
 * a reason instead of rejecting, and never logs the token.
 */
export async function dispatchBrowserWorker(reason: string): Promise<DispatchResult> {
  const info = workerDispatchInfo();
  if (!info.configured) return { dispatched: false, reason: 'not-configured' };

  const cooldown = Number(process.env.GITHUB_WORKER_COOLDOWN_MS || '') || DEFAULT_COOLDOWN_MS;
  const since = Date.now() - lastDispatchAt;
  if (lastDispatchAt > 0 && since < cooldown) {
    return { dispatched: false, reason: 'cooldown' };
  }
  lastDispatchAt = Date.now();

  const url = `https://api.github.com/repos/${info.repo}/actions/workflows/${info.workflow}/dispatches`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GITHUB_WORKER_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'veyra-worker-dispatch',
      },
      body: JSON.stringify({ ref: info.ref, inputs: {} }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = `workflow_dispatch responded ${response.status}`;
      logger.warn('worker-dispatch', 'dispatch failed', { reason, status: response.status });
      return { dispatched: false, reason: 'error', detail };
    }
    logger.info('worker-dispatch', 'browser worker dispatched', { reason, repo: info.repo, ref: info.ref });
    return { dispatched: true };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    logger.warn('worker-dispatch', 'dispatch failed', { reason, error: detail });
    return { dispatched: false, reason: 'error', detail };
  } finally {
    clearTimeout(timer);
  }
}
