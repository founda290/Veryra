import { getStore } from '@/lib/store';
import { startScan, mergeConfig, MAX_PAGES_PER_SCAN, MAX_CAPTURES_PER_SCAN, MAX_ACTIVE_SCANS_PER_USER } from '@/lib/scanner';
import { audit, badRequest, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import type { ScanConfig } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');
    const scans = await store.listScans(projectId, auth.user.id);
    return json({
      scans,
      limits: {
        maxPagesPerScan: MAX_PAGES_PER_SCAN,
        maxCapturesPerScan: MAX_CAPTURES_PER_SCAN,
        maxActiveScansPerUser: MAX_ACTIVE_SCANS_PER_USER,
      },
    });
  } catch (e) {
    return serverError(e, 'list scans');
  }
}

export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const parsed = await readJson<{ url?: string; config?: Partial<ScanConfig> }>(request);
    if (!parsed.ok) return parsed.error;
    const url = (parsed.body.url || '').trim();
    if (!url) return badRequest('A URL to scan is required.');

    const result = await startScan({ ownerId: auth.user.id, projectId, url, config: parsed.body.config });
    if (!result.ok) {
      const status = result.code === 'backpressure' ? 429 : 400;
      return json({ error: result.error, code: result.code }, { status });
    }
    await audit(auth.user, 'scan.request', 'scan', result.scan.id, {
      url: result.scan.sourceUrl,
      mode: mergeConfig(parsed.body.config).mode,
    });
    return json({ scan: result.scan }, { status: 201 });
  } catch (e) {
    return serverError(e, 'create scan');
  }
}
