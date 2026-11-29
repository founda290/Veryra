import { getStore } from '@/lib/store';
import { deleteObject } from '@/lib/storage';
import { variationCss, renameVariation, duplicateVariation } from '@/lib/redesign';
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
  return { variation, error: null, project };
}

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { variation, error } = await loadOwned(id, auth.user.id);
    if (error || !variation) return error ?? notFound('Variation');

    const store = getStore();
    const operations = await store.listOperations(id);
    const page = await store.getPage(variation.pageId);
    const baseline = page ? (await store.listScreenshots(page.scanId)).filter((s) => s.pageId === page.id && s.kind === 'capture') : [];
    const preview = variation.previewScreenshotId ? await store.getScreenshot(variation.previewScreenshotId) : null;

    return json({
      variation,
      operations,
      applied: operations.filter((o) => o.operationOrder <= variation.undoPointer),
      undone: operations.filter((o) => o.operationOrder > variation.undoPointer),
      css: await variationCss(id),
      designTokens: variation.designTokens,
      page: page ? { id: page.id, url: page.url, title: page.title, status: page.status } : null,
      baselineCaptures: baseline.map((s) => ({
        id: s.id,
        devicePreset: s.devicePreset,
        browserEngine: s.browserEngine,
        captureType: s.captureType,
        width: s.width,
        height: s.height,
        url: s.url,
      })),
      preview: preview
        ? {
            id: preview.id,
            url: preview.url,
            width: preview.width,
            height: preview.height,
            devicePreset: preview.devicePreset,
            createdAt: preview.createdAt,
          }
        : null,
      fidelity:
        'Isolated preview rendered from a captured HTML snapshot with generated CSS overrides. Style-level changes are faithful; scripts, auth-gated content and live data are not reproduced. The original website was never modified.',
    });
  } catch (e) {
    return serverError(e, 'get variation');
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { variation, error } = await loadOwned(id, auth.user.id);
    if (error || !variation) return error ?? notFound('Variation');

    const parsed = await readJson<{ name?: string; direction?: string; rationale?: string; duplicate?: boolean }>(request);
    if (!parsed.ok) return parsed.error;

    const store = getStore();
    if (parsed.body.duplicate) {
      const copy = await duplicateVariation(id, parsed.body.name);
      if (!copy) return notFound('Variation');
      await audit(auth.user, 'variation.duplicate', 'variation', copy.id, { sourceId: id });
      return json({ variation: copy }, { status: 201 });
    }
    if (parsed.body.name !== undefined) {
      const renamed = await renameVariation(id, String(parsed.body.name));
      if (!renamed) return badRequest('A variation name is required.');
      await audit(auth.user, 'variation.rename', 'variation', id, { name: renamed.name });
      return json({ variation: renamed });
    }
    const updated = {
      ...variation,
      direction: parsed.body.direction !== undefined ? String(parsed.body.direction).slice(0, 160) : variation.direction,
      rationale: parsed.body.rationale !== undefined ? String(parsed.body.rationale).slice(0, 1200) : variation.rationale,
      updatedAt: new Date().toISOString(),
    };
    await store.updateVariation(updated);
    await audit(auth.user, 'variation.update', 'variation', id, {});
    return json({ variation: updated });
  } catch (e) {
    return serverError(e, 'update variation');
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { variation, error } = await loadOwned(id, auth.user.id);
    if (error || !variation) return error ?? notFound('Variation');

    const store = getStore();
    // Remove preview objects belonging to this variation.
    if (variation.previewScreenshotId) {
      const shot = await store.getScreenshot(variation.previewScreenshotId);
      if (shot) {
        await deleteObject(shot.storageKey);
        await store.deleteScreenshot(shot.id);
      }
    }
    await store.deleteVariation(id);
    await audit(auth.user, 'variation.delete', 'variation', id, { name: variation.name });
    return json({ ok: true });
  } catch (e) {
    return serverError(e, 'delete variation');
  }
}
