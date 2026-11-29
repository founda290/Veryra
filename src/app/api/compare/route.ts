import { getStore } from '@/lib/store';
import { compareScreenshots } from '@/lib/scanner';
import { diffBands } from '@/lib/image';
import { getObject } from '@/lib/storage';
import { audit, badRequest, forbidden, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import type { Screenshot } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Mask {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function owns(store: ReturnType<typeof getStore>, shot: Screenshot | null, userId: string): Promise<boolean> {
  if (!shot) return false;
  const projects = await store.listProjects(userId);
  const ids = new Set(projects.map((p) => p.id));
  if (ids.has(shot.scanId)) return true;
  for (const pid of ids) {
    const scans = await store.listScans(pid, userId);
    if (scans.some((s) => s.id === shot.scanId)) return true;
  }
  const variationId = (shot.metadata as { variationId?: string } | null)?.variationId;
  if (variationId) {
    const variation = await store.getVariation(variationId);
    if (variation && ids.has(variation.projectId)) return true;
  }
  return false;
}

/**
 * Pixel comparison of two screenshots. Normalises dimensions, optionally masks
 * dynamic regions, and returns heatmap/overlay/side-by-side artefacts plus a
 * vertical band breakdown for layout-shift localisation.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const parsed = await readJson<{ aId?: string; bId?: string; masks?: Mask[]; bands?: boolean }>(request);
    if (!parsed.ok) return parsed.error;
    const { aId, bId, masks, bands } = parsed.body;
    if (!aId || !bId) return badRequest('Two screenshot ids (aId, bId) are required.');
    if (masks && (!Array.isArray(masks) || masks.length > 20)) return badRequest('At most 20 mask regions are allowed.');
    for (const m of masks || []) {
      if ([m?.x, m?.y, m?.width, m?.height].some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
        return badRequest('Mask regions need finite, non-negative x, y, width and height.');
      }
    }

    const store = getStore();
    const a = await store.getScreenshot(aId);
    const b = await store.getScreenshot(bId);
    if (!a || !b) return notFound('Screenshot');
    if (!(await owns(store, a, auth.user.id))) return forbidden('You do not have access to the first screenshot.');
    if (!(await owns(store, b, auth.user.id))) return forbidden('You do not have access to the second screenshot.');

    const { ids, diffPercentage } = await compareScreenshots(aId, bId, masks);
    const heatmap = ids['heatmap'] ? await store.getScreenshot(ids['heatmap']) : null;
    const meta = (heatmap?.metadata ?? {}) as Record<string, unknown>;

    let bandAnalysis: { index: number; y: number; height: number; diffPercentage: number }[] | null = null;
    if (bands) {
      const [aBuf, bBuf] = [await getObject(a.storageKey), await getObject(b.storageKey)];
      if (aBuf && bBuf) bandAnalysis = await diffBands(aBuf, bBuf);
    }

    await audit(auth.user, 'compare.create', 'screenshot', aId, { bId, diffPercentage, masked: masks?.length ?? 0 });

    return json({
      diffPercentage,
      changedPixels: meta.changedPixels ?? null,
      totalPixels: meta.totalPixels ?? null,
      identical: meta.identical ?? null,
      dimensionMismatch: meta.dimensionMismatch ?? null,
      maskedRegions: meta.maskedRegions ?? null,
      toleranceApplied: meta.toleranceApplied ?? false,
      artifacts: ids,
      bands: bandAnalysis,
      conditions: {
        a: {
          device: a.devicePreset,
          engine: a.browserEngine,
          viewport: `${a.viewportWidth}×${a.viewportHeight}`,
          scale: a.deviceScaleFactor,
          dimensions: `${a.width}×${a.height}`,
          captureType: a.captureType,
        },
        b: {
          device: b.devicePreset,
          engine: b.browserEngine,
          viewport: `${b.viewportWidth}×${b.viewportHeight}`,
          scale: b.deviceScaleFactor,
          dimensions: `${b.width}×${b.height}`,
          captureType: b.captureType,
        },
        matched:
          a.devicePreset === b.devicePreset &&
          a.browserEngine === b.browserEngine &&
          a.viewportWidth === b.viewportWidth &&
          a.deviceScaleFactor === b.deviceScaleFactor &&
          a.captureType === b.captureType,
      },
    });
  } catch (e) {
    return serverError(e, 'compare screenshots');
  }
}
