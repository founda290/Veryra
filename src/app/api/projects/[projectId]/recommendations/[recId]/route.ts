import { getStore, nowIso } from '@/lib/store';
import { audit, badRequest, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import type { RecStatus } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ projectId: string; recId: string }> };

const STATUSES: RecStatus[] = ['open', 'accepted', 'rejected', 'dismissed', 'revisited'];

/** Change the review state of a recommendation (accept / reject / dismiss / revisit). */
export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId, recId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const recommendations = await store.listProjectRecommendations(projectId);
    const rec = recommendations.find((r) => r.id === recId);
    if (!rec) return notFound('Recommendation');

    const parsed = await readJson<{ status?: string; note?: string }>(request);
    if (!parsed.ok) return parsed.error;
    const status = parsed.body.status as RecStatus;
    if (!status || !STATUSES.includes(status)) return badRequest(`Unsupported status. Supported: ${STATUSES.join(', ')}.`);

    const updated = { ...rec, status, createdAt: rec.createdAt, updatedAt: nowIso() } as typeof rec;
    await store.updateRecommendation(updated);
    await audit(auth.user, `recommendation.${status}`, 'recommendation', recId, {
      priority: rec.priority,
      category: rec.category,
      note: parsed.body.note?.slice(0, 300),
    });
    return json({ recommendation: updated });
  } catch (e) {
    return serverError(e, 'update recommendation');
  }
}
