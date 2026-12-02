import { getStore } from '@/lib/store';
import { json, notFound, requireUserOr401, serverError } from '@/lib/api';
import { queueStats, reapStaleJobs } from '@/lib/queue';
import { dispatchBrowserWorker } from '@/lib/worker-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ scanId: string }> };

/** Scan status, progress, pages, tasks and jobs — the polling endpoint for the UI. */
export async function GET(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { scanId } = await ctx.params;
    const store = getStore();
    const scan = await store.getScan(scanId, auth.user.id);
    if (!scan) return notFound('Scan');

    // Self-healing on a serverless web tier: the external worker (GitHub
    // Actions) is the sole executor, so the poll is the natural place to
    // recover interrupted work. Jobs whose process died mid-run are re-queued
    // by the stale reaper, and while the scan is active with work waiting the
    // poll nudges the worker (cooldown-throttled, best-effort).
    let workerNudged = false;
    if (['queued', 'discovering', 'capturing', 'analysing'].includes(scan.status)) {
      try {
        await reapStaleJobs();
      } catch {
        /* best-effort */
      }
      try {
        const scanJobs = await store.listJobs(scanId);
        if (scanJobs.some((j) => j.status === 'queued')) {
          void (async () => {
            const { after } = await import('next/server');
            after(() => dispatchBrowserWorker(`scan-poll:${scanId}`).catch(() => undefined));
          })().catch(() => {
            void dispatchBrowserWorker(`scan-poll:${scanId}`).catch(() => undefined);
          });
          workerNudged = true;
        }
      } catch {
        /* best-effort */
      }
    }

    const url = new URL(request.url);
    const detail = url.searchParams.get('detail') !== '0';

    const [pages, tasks, jobs] = await Promise.all([
      store.listPages(scanId),
      detail ? store.listTasks(scanId) : Promise.resolve([]),
      detail ? store.listJobs(scanId) : Promise.resolve([]),
    ]);
    const screenshots = detail ? await store.listScreenshots(scanId) : [];

    return json({
      scan,
      pages,
      tasks,
      jobs: jobs.map((j) => ({
        id: j.id,
        type: j.type,
        status: j.status,
        attempts: j.attempts,
        maxAttempts: j.maxAttempts,
        error: j.error,
        updatedAt: j.updatedAt,
      })),
      screenshots: screenshots.map((s) => ({
        id: s.id,
        pageId: s.pageId,
        kind: s.kind,
        devicePreset: s.devicePreset,
        browserEngine: s.browserEngine,
        captureType: s.captureType,
        width: s.width,
        height: s.height,
        viewportWidth: s.viewportWidth,
        viewportHeight: s.viewportHeight,
        deviceScaleFactor: s.deviceScaleFactor,
        title: s.title,
        partial: s.partial,
        saved: s.saved,
        temporary: s.temporary,
        expiresAt: s.expiresAt,
        name: s.name,
        url: s.url,
        thumbKey: s.thumbKey,
        metadata: s.metadata,
        createdAt: s.createdAt,
      })),
      queue: queueStats(),
      workerNudged,
    });
  } catch (e) {
    return serverError(e, 'get scan');
  }
}
