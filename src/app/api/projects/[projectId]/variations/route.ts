import { getStore } from '@/lib/store';
import { createVariation, generateRuleBasedVariations, deriveDirections } from '@/lib/redesign';
import { audit, badRequest, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';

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
    const variations = await store.listVariations(projectId);
    const withOps = await Promise.all(
      variations.map(async (v) => {
        const ops = await store.listOperations(v.id);
        return { ...v, operationCount: ops.length, appliedCount: ops.filter((o) => o.operationOrder <= v.undoPointer).length };
      }),
    );
    return json({ variations: withOps });
  } catch (e) {
    return serverError(e, 'list variations');
  }
}

/**
 * Create a variation, or generate rule-based alternative directions derived from
 * the measured design profile. AI-generated directions come from the assistant.
 */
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
      name?: string;
      direction?: string;
      rationale?: string;
      generateAlternatives?: boolean;
      deviceAssessment?: string;
    }>(request);
    if (!parsed.ok) return parsed.error;
    const pageId = parsed.body.pageId;
    if (!pageId) return badRequest('A pageId is required.');
    const page = await store.getPage(pageId);
    if (!page) return notFound('Page');
    const scans = await store.listScans(projectId, auth.user.id);
    if (!scans.some((s) => s.id === page.scanId)) return badRequest('That page does not belong to this project.');

    if (parsed.body.generateAlternatives) {
      const profile = await store.getProfile(pageId);
      if (!profile) return badRequest('No design profile captured for this page yet — run a scan first.');
      const created = await generateRuleBasedVariations(projectId, pageId);
      await audit(auth.user, 'variation.generate_alternatives', 'project', projectId, { pageId, count: created.length });
      return json(
        {
          variations: created,
          basis: 'rule-based (derived from measured profile values — not AI-generated)',
          availableDirections: deriveDirections(profile).map((d) => ({
            name: d.name,
            direction: d.direction,
            rationale: d.rationale,
            operations: d.operations.length,
          })),
        },
        { status: 201 },
      );
    }

    const variation = await createVariation({
      projectId,
      pageId,
      name: parsed.body.name || 'Untitled variation',
      direction: parsed.body.direction,
      rationale: parsed.body.rationale,
      deviceAssessment: parsed.body.deviceAssessment,
      origin: 'manual',
    });
    await audit(auth.user, 'variation.create', 'variation', variation.id, { pageId, name: variation.name });
    return json({ variation }, { status: 201 });
  } catch (e) {
    return serverError(e, 'create variation');
  }
}
