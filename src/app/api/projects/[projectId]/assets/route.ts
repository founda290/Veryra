import { getStore, uid, nowIso } from '@/lib/store';
import { getObject, putObject } from '@/lib/storage';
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
    const assets = await store.listAssets(projectId);
    return json({ assets });
  } catch (e) {
    return serverError(e, 'list assets');
  }
}

/**
 * Explicitly save a temporary screenshot as a permanent asset. This is the only
 * path that persists a capture beyond its TTL — consent is required by design.
 */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const parsed = await readJson<{ screenshotId?: string; name?: string }>(request);
    if (!parsed.ok) return parsed.error;
    const screenshotId = parsed.body.screenshotId;
    if (!screenshotId) return badRequest('screenshotId is required.');

    const shot = await store.getScreenshot(screenshotId);
    if (!shot) return notFound('Screenshot');
    const scans = await store.listScans(projectId, auth.user.id);
    const ownedByScan = scans.some((s) => s.id === shot.scanId);
    let owned = ownedByScan || shot.scanId === projectId;
    if (!owned) {
      const variationId = (shot.metadata as { variationId?: string } | null)?.variationId;
      if (variationId) {
        const variation = await store.getVariation(variationId);
        owned = Boolean(variation && variation.projectId === projectId);
      }
    }
    if (!owned) return badRequest('That screenshot does not belong to this project.');

    const buf = await getObject(shot.storageKey);
    if (!buf) return notFound('Screenshot object');

    // Copy to a permanent location so deleting the scan cannot remove saved work.
    const ext = shot.storageKey.split('.').pop() || 'png';
    const permanentKey = `assets/${projectId}/${uid()}.${ext}`;
    await putObject(permanentKey, buf);

    await store.updateScreenshot({
      ...shot,
      saved: true,
      temporary: false,
      expiresAt: null,
      name: parsed.body.name?.slice(0, 160) ?? shot.name,
    });
    const asset = await store.addAsset({
      id: uid(),
      ownerId: auth.user.id,
      projectId,
      storageKey: permanentKey,
      assetType: `screenshot/${shot.kind}`,
      metadata: {
        screenshotId: shot.id,
        name: parsed.body.name ?? shot.name,
        format: shot.format,
        width: shot.width,
        height: shot.height,
        devicePreset: shot.devicePreset,
        browserEngine: shot.browserEngine,
        pageUrl: shot.pageUrl,
        bytes: buf.length,
        checksum: shot.checksum,
      },
      createdAt: nowIso(),
    });
    await audit(auth.user, 'asset.save', 'asset', asset.id, { screenshotId, bytes: buf.length });
    return json({ asset, screenshot: { ...shot, saved: true, temporary: false, expiresAt: null } }, { status: 201 });
  } catch (e) {
    return serverError(e, 'save asset');
  }
}
