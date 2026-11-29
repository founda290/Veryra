import { getStore } from '@/lib/store';
import { createExport, EXPORT_TTL_HOURS, type ExportOptions } from '@/lib/exports';
import { audit, badRequest, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import { SUPPORTED_FORMATS } from '@/lib/image';
import type { ExportType } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ projectId: string }> };

const TYPES: ExportType[] = ['markdown', 'json', 'css', 'pdf', 'zip', ...SUPPORTED_FORMATS];
const AGENTS = ['generic', 'opencode', 'codex', 'claude-code'];

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');
    const exports_ = await store.listExports(projectId);
    return json({ exports: exports_, supportedTypes: TYPES, agents: AGENTS, ttlHours: EXPORT_TTL_HOURS });
  } catch (e) {
    return serverError(e, 'list exports');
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

    const parsed = await readJson<{
      exportType?: ExportType;
      scanId?: string;
      pageId?: string;
      variationId?: string;
      screenshotIds?: string[];
      format?: string;
      agent?: string;
      includeScreenshots?: boolean;
    }>(request);
    if (!parsed.ok) return parsed.error;

    const exportType = parsed.body.exportType;
    if (!exportType || !TYPES.includes(exportType)) return badRequest(`Unsupported exportType. Supported: ${TYPES.join(', ')}.`);
    if (parsed.body.agent && !AGENTS.includes(parsed.body.agent)) return badRequest(`Unsupported agent. Supported: ${AGENTS.join(', ')}.`);
    if (
      ['png', 'jpeg', 'webp', 'avif'].includes(exportType) &&
      parsed.body.format &&
      !SUPPORTED_FORMATS.includes(parsed.body.format as never)
    ) {
      return badRequest(`Unsupported image format. Supported: ${SUPPORTED_FORMATS.join(', ')}.`);
    }
    if (parsed.body.screenshotIds && parsed.body.screenshotIds.length > 60) {
      return badRequest('At most 60 screenshots per export.');
    }

    const options: ExportOptions = {
      scanId: parsed.body.scanId,
      pageId: parsed.body.pageId,
      variationId: parsed.body.variationId,
      screenshotIds: parsed.body.screenshotIds,
      agent: (parsed.body.agent as NonNullable<ExportOptions['agent']>) || 'generic',
      includeScreenshots: parsed.body.includeScreenshots !== false,
    };
    if (parsed.body.variationId) {
      const variation = await store.getVariation(parsed.body.variationId);
      if (!variation || variation.projectId !== projectId) return badRequest('That variation does not belong to this project.');
    }
    if (parsed.body.scanId) {
      const scan = await store.getScan(parsed.body.scanId, auth.user.id);
      if (!scan || scan.projectId !== projectId) return badRequest('That scan does not belong to this project.');
    }

    const record = await createExport({ projectId, ownerId: auth.user.id, exportType, options });
    await audit(auth.user, 'export.request', 'export', record.id, { exportType, agent: options.agent });
    return json({ export: record, downloadUrl: `/api/exports/${record.id}/download` }, { status: 202 });
  } catch (e) {
    return serverError(e, 'create export');
  }
}
