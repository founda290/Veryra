import { getStore } from '@/lib/store';
import { applyOperation, variationCss } from '@/lib/redesign';
import { OPERATION_TYPES } from '@/lib/operations';
import { audit, badRequest, forbidden, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Apply one or more validated design operations to a variation. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const variation = await store.getVariation(id);
    if (!variation) return notFound('Variation');
    const project = await store.getProject(variation.projectId, auth.user.id);
    if (!project) return forbidden('You do not have access to this variation.');

    const parsed = await readJson<{ operations?: unknown[]; operation?: unknown; devicePreset?: string; render?: boolean }>(request);
    if (!parsed.ok) return parsed.error;
    const input = parsed.body.operations ?? (parsed.body.operation ? [parsed.body.operation] : []);
    if (!Array.isArray(input) || !input.length) {
      return badRequest(`Provide "operations" (array) or "operation" (object). Supported operations: ${OPERATION_TYPES.join(', ')}.`);
    }
    if (input.length > 20) return badRequest('At most 20 operations per request.');

    const applied: unknown[] = [];
    const rejected: { operation: unknown; error: string }[] = [];
    let latest = variation;
    for (const raw of input) {
      // Render only after the last operation to avoid redundant captures.
      const isLast = raw === input[input.length - 1];
      const result = await applyOperation(id, raw, {
        render: isLast && parsed.body.render !== false,
        devicePreset: parsed.body.devicePreset,
        actor: auth.user.id,
      });
      if (result.ok) {
        applied.push(result.operation);
        if (result.variation) latest = result.variation;
      } else rejected.push({ operation: raw, error: result.error || 'Rejected by the operation schema' });
    }

    await audit(auth.user, 'variation.apply_operations', 'variation', id, { applied: applied.length, rejected: rejected.length });
    const refreshed = (await store.getVariation(id)) ?? latest;
    return json(
      {
        variation: refreshed,
        applied,
        rejected,
        css: await variationCss(id),
        designTokens: refreshed.designTokens,
        previewJobQueued: applied.length > 0 && parsed.body.render !== false,
      },
      { status: applied.length ? 200 : 400 },
    );
  } catch (e) {
    return serverError(e, 'apply operations');
  }
}

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const variation = await store.getVariation(id);
    if (!variation) return notFound('Variation');
    const project = await store.getProject(variation.projectId, auth.user.id);
    if (!project) return forbidden('You do not have access to this variation.');
    const operations = await store.listOperations(id);
    return json({
      variation,
      operations,
      applied: operations.filter((o) => o.operationOrder <= variation.undoPointer),
      undone: operations.filter((o) => o.operationOrder > variation.undoPointer),
      css: await variationCss(id),
      supportedOperations: OPERATION_TYPES,
    });
  } catch (e) {
    return serverError(e, 'list operations');
  }
}
