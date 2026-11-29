import { getStore } from '@/lib/store';
import { undo, redo, restoreRevision } from '@/lib/redesign';
import { audit, badRequest, forbidden, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(id: string, userId: string) {
  const store = getStore();
  const variation = await store.getVariation(id);
  if (!variation) return { variation: null, error: notFound('Variation') as Response };
  const project = await store.getProject(variation.projectId, userId);
  if (!project) return { variation: null, error: forbidden('You do not have access to this variation.') as Response };
  return { variation, error: null };
}

/** Revision history: undo, redo and restore-to-revision. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { variation, error } = await loadOwned(id, auth.user.id);
    if (error || !variation) return error ?? notFound('Variation');

    const parsed = await readJson<{ action?: 'undo' | 'redo' | 'restore'; order?: number }>(request);
    if (!parsed.ok) return parsed.error;
    const action = parsed.body.action;
    if (!action || !['undo', 'redo', 'restore'].includes(action)) {
      return badRequest('action must be one of: undo, redo, restore.');
    }

    const store = getStore();
    let updated = variation;
    if (action === 'undo') {
      if (variation.undoPointer <= 0) return badRequest('Nothing left to undo — the variation is at its earliest revision.');
      updated = (await undo(id)) ?? variation;
    } else if (action === 'redo') {
      const ops = await store.listOperations(id);
      if (variation.undoPointer >= ops.length) return badRequest('Nothing to redo — you are at the latest revision.');
      updated = (await redo(id)) ?? variation;
    } else {
      const order = parsed.body.order;
      if (typeof order !== 'number' || !Number.isInteger(order) || order < 0) {
        return badRequest('restore requires a non-negative integer "order" (the operation index to restore to).');
      }
      const ops = await store.listOperations(id);
      if (order > ops.length) return badRequest(`order ${order} exceeds the recorded history (${ops.length} operations).`);
      updated = (await restoreRevision(id, order)) ?? variation;
    }

    const operations = await store.listOperations(id);
    await audit(auth.user, `variation.${action}`, 'variation', id, { revision: updated.revision, undoPointer: updated.undoPointer });
    return json({
      variation: updated,
      operations,
      applied: operations.filter((o) => o.operationOrder <= updated.undoPointer),
      undone: operations.filter((o) => o.operationOrder > updated.undoPointer),
      canUndo: updated.undoPointer > 0,
      canRedo: updated.undoPointer < operations.length,
      previewRequeued: true,
    });
  } catch (e) {
    return serverError(e, 'variation history');
  }
}
