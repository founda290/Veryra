import { getStore } from '@/lib/store';
import { analysePage } from '@/lib/scanner';
import { audit, badRequest, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import type { Audit } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ projectId: string }> };

const SCOPES: Audit['scope'][] = [
  'full-site',
  'page',
  'section',
  'device',
  'typography',
  'colour',
  'spacing',
  'responsive',
  'accessibility',
];

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const url = new URL(_request.url);
    const pageId = url.searchParams.get('pageId');
    const category = url.searchParams.get('category');
    const priority = url.searchParams.get('priority');

    const audits = (await store.listAudits(projectId)).filter((a) => !pageId || a.pageId === pageId);
    const recommendations = (await store.listProjectRecommendations(projectId))
      .filter((r) => !pageId || r.pageId === pageId)
      .filter((r) => !category || r.category === category)
      .filter((r) => !priority || r.priority === priority);

    return json({
      audits: audits.map((a) => ({ ...a, findings: recommendations.filter((r) => r.auditId === a.id).length })),
      recommendations,
      filters: { scopes: SCOPES, pageId, category, priority },
      counts: {
        total: recommendations.length,
        byPriority: recommendations.reduce<Record<string, number>>((acc, r) => {
          acc[r.priority] = (acc[r.priority] || 0) + 1;
          return acc;
        }, {}),
        byCategory: recommendations.reduce<Record<string, number>>((acc, r) => {
          acc[r.category] = (acc[r.category] || 0) + 1;
          return acc;
        }, {}),
        byStatus: recommendations.reduce<Record<string, number>>((acc, r) => {
          acc[r.status] = (acc[r.status] || 0) + 1;
          return acc;
        }, {}),
      },
    });
  } catch (e) {
    return serverError(e, 'list audits');
  }
}

/** Run an audit over a captured page (optionally scoped to a category or device). */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const parsed = await readJson<{
      pageId?: string;
      scope?: Audit['scope'];
      category?: string;
      devicePreset?: string;
      sectionId?: string;
    }>(request);
    if (!parsed.ok) return parsed.error;
    const pageId = parsed.body.pageId;
    if (!pageId) return badRequest('A pageId is required.');
    const scope = parsed.body.scope || 'page';
    if (!SCOPES.includes(scope)) return badRequest(`Unsupported scope. Supported: ${SCOPES.join(', ')}.`);

    const page = await store.getPage(pageId);
    if (!page) return notFound('Page');
    const scans = await store.listScans(projectId, auth.user.id);
    if (!scans.some((s) => s.id === page.scanId)) return badRequest('That page does not belong to this project.');

    const profile = await store.getProfile(pageId);
    if (!profile) {
      return badRequest(
        'No design profile for this page yet. Profiles are produced during capture with section extraction enabled — re-run the scan.',
      );
    }

    const result = await analysePage({
      ownerId: auth.user.id,
      projectId,
      pageId,
      scanId: page.scanId,
      scope,
      category: parsed.body.category,
      devicePreset: parsed.body.devicePreset,
      sectionId: parsed.body.sectionId,
    });
    const created = await store.getAudit(result.auditId);
    const recommendations = created ? await store.listRecommendations(created.id) : [];
    await audit(auth.user, 'audit.run', 'audit', result.auditId, {
      pageId,
      scope,
      findings: result.findings,
      aiEnhanced: result.aiEnhanced,
    });
    return json({ audit: created, recommendations, aiEnhanced: result.aiEnhanced }, { status: 201 });
  } catch (e) {
    return serverError(e, 'run audit');
  }
}
