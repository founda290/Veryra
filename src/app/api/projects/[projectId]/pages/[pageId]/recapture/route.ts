import type { NextResponse } from 'next/server';
import { getStore, uid, nowIso } from '@/lib/store';
import { enqueueJob } from '@/lib/queue';
import { mergeConfig, scanLimits } from '@/lib/scanner';
import { getDevice, DEVICE_PRESETS } from '@/lib/devices';
import { audit, badRequest, forbidden, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import type { BrowserEngine, CaptureTask, CaptureType, ScanConfig } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Ctx = { params: Promise<{ projectId: string; pageId: string }> };

/**
 * Re-capture a single discovered page on chosen devices/engines. Creates real
 * capture tasks and enqueues real jobs — nothing is simulated.
 */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId, pageId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const page = await store.getPage(pageId);
    if (!page) return notFound('Page');
    const scan = await store.getScan(page.scanId, auth.user.id);
    if (!scan || scan.projectId !== projectId) return forbidden('That page does not belong to this project.');

    interface RecaptureBody {
      devices?: string[];
      engines?: BrowserEngine[];
      captureTypes?: CaptureType[];
      readiness?: ScanConfig['readiness'];
      delayMs?: number;
    }
    const parsed: { ok: true; body: RecaptureBody } | { ok: false; error: NextResponse } = await readJson<RecaptureBody>(request).catch(
      () => ({ ok: true as const, body: {} as RecaptureBody }),
    );
    if (!parsed.ok) return parsed.error;
    const body: RecaptureBody = parsed.body;

    const devices = (body.devices?.length ? body.devices : mergeConfig().devices)
      .filter((d) => Boolean(getDevice(d)))
      .slice(0, DEVICE_PRESETS.length);
    if (!devices.length) return badRequest('Select at least one valid device preset.');
    const engines = (body.engines?.length ? body.engines : scan.config.engines)
      .filter((e): e is BrowserEngine => ['chromium', 'firefox', 'webkit'].includes(e))
      .slice(0, 3);
    if (!engines.length) return badRequest('Select at least one browser engine.');
    const captureTypes = (body.captureTypes?.length ? body.captureTypes : scan.config.captureTypes)
      .filter((c): c is CaptureType => ['full-page', 'viewport'].includes(c))
      .slice(0, 2);
    if (!captureTypes.length) return badRequest('Select at least one capture type (full-page or viewport).');

    const requested = devices.length * engines.length * captureTypes.length;
    const limits = scanLimits();
    if (limits.maxCaptures > 0 && scan.progress.total + requested > limits.maxCaptures) {
      return badRequest(
        `That would exceed the per-scan capture limit (${limits.maxCaptures}). This scan already has ${scan.progress.total} task(s); you requested ${requested}.`,
      );
    }

    const tasks: CaptureTask[] = [];
    for (const deviceId of devices) {
      const device = getDevice(deviceId)!;
      for (const engine of engines) {
        for (const captureType of captureTypes) {
          tasks.push({
            id: uid(),
            scanId: scan.id,
            pageId: page.id,
            browserEngine: engine,
            viewportWidth: device.width,
            viewportHeight: device.height,
            deviceScaleFactor: device.deviceScaleFactor,
            devicePreset: device.id,
            captureType,
            status: 'queued',
            attempts: 0,
            createdAt: nowIso(),
            completedAt: null,
            error: null,
          });
        }
      }
    }

    const config: ScanConfig = {
      ...scan.config,
      devices,
      engines,
      captureTypes,
      readiness: body.readiness ?? scan.config.readiness,
      delayMs: body.delayMs ?? scan.config.delayMs,
    };

    for (const t of tasks) await store.addTask(t);
    await store.updatePage({ ...page, status: 'queued', errorCode: null });
    await store.updateScan({
      ...scan,
      config,
      progress: { ...scan.progress, queued: scan.progress.queued + tasks.length, total: scan.progress.total + tasks.length },
      status: scan.status === 'completed' || scan.status === 'failed' ? 'capturing' : scan.status,
      notes: [...scan.notes, `Recapture of ${page.url} requested for ${devices.length} device(s) at ${nowIso()}`].slice(-40),
    });

    const jobIds: string[] = [];
    for (const t of tasks) {
      const job = await enqueueJob({
        type: 'page-capture',
        ownerId: auth.user.id,
        projectId,
        scanId: scan.id,
        payload: { taskId: t.id, scanId: scan.id, readiness: config.readiness, delayMs: config.delayMs },
        priority: 4,
        maxAttempts: 2,
        idempotencyKey: `page-capture:${t.id}`,
      });
      jobIds.push(job.id);
    }

    await audit(auth.user, 'page.recapture', 'page', page.id, { scanId: scan.id, tasks: tasks.length, devices, engines, captureTypes });
    return json({ page: { ...page, status: 'queued' }, tasks, jobIds, config }, { status: 202 });
  } catch (e) {
    return serverError(e, 'recapture page');
  }
}
