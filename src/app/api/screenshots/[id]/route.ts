import { getStore, uid, nowIso } from '@/lib/store';
import { getObject, deleteObject, putObject, checksum } from '@/lib/storage';
import { convert, inspectImage, SUPPORTED_FORMATS, type ImageFormat } from '@/lib/image';
import { audit, badRequest, forbidden, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import { enqueueJob } from '@/lib/queue';
import { screenshotTtlHours } from '@/lib/scanner';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(id: string, userId: string) {
  const store = getStore();
  const shot = await store.getScreenshot(id);
  if (!shot) return { error: notFound('Screenshot') as Response, shot: null };
  // Ownership is resolved through the scan, or through the project for previews.
  if (shot.scanId) {
    const scans = await store.listProjects(userId).then((ps) => Promise.all(ps.map((p) => store.listScans(p.id, userId))));
    const owned = scans.flat().some((s) => s.id === shot.scanId);
    if (owned) return { shot, error: null };
  }
  const projects = await store.listProjects(userId);
  if (projects.some((p) => p.id === shot.scanId)) return { shot, error: null };
  if ((shot.metadata as { variationId?: string } | null)?.variationId) {
    const variation = await store.getVariation(String((shot.metadata as { variationId: string }).variationId));
    if (variation && projects.some((p) => p.id === variation.projectId)) return { shot, error: null };
  }
  logger.warn('api', 'screenshot access denied', { screenshotId: id, userId });
  return { shot: null, error: forbidden('You do not have access to this screenshot.') as Response };
}

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { shot, error } = await loadOwned(id, auth.user.id);
    if (error || !shot) return error ?? notFound('Screenshot');

    const store = getStore();
    const buf = await getObject(shot.storageKey);
    const info = buf ? await inspectImage(buf) : null;
    const sections = shot.pageId ? await store.listSections(shot.pageId) : [];
    return json({
      screenshot: shot,
      object: { present: Boolean(buf), bytes: buf?.length ?? null, decoded: info },
      sections: shot.kind === 'capture' ? sections : [],
      expiresAt: shot.expiresAt,
      temporary: shot.temporary,
      saved: shot.saved,
    });
  } catch (e) {
    return serverError(e, 'get screenshot');
  }
}

/** Resolve the project that owns a screenshot (through its scan, or a variation). */
async function resolveProjectId(shot: { scanId: string; metadata: Record<string, unknown> }, userId: string): Promise<string> {
  const store = getStore();
  const projects = await store.listProjects(userId);
  if (projects.some((p) => p.id === shot.scanId)) return shot.scanId;
  for (const project of projects) {
    const scans = await store.listScans(project.id, userId);
    if (scans.some((s) => s.id === shot.scanId)) return project.id;
  }
  const variationId = (shot.metadata as { variationId?: string } | null)?.variationId;
  if (variationId) {
    const variation = await store.getVariation(variationId);
    if (variation && projects.some((p) => p.id === variation.projectId)) return variation.projectId;
  }
  return projects[0]?.id ?? shot.scanId;
}

/** Rename, save (persist beyond TTL) or unsave a screenshot. */
export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { shot, error } = await loadOwned(id, auth.user.id);
    if (error || !shot) return error ?? notFound('Screenshot');

    const parsed = await readJson<{ name?: string; saved?: boolean }>(request);
    if (!parsed.ok) return parsed.error;

    const store = getStore();
    const updated = { ...shot };
    if (parsed.body.name !== undefined) {
      const name = String(parsed.body.name).trim().slice(0, 160);
      updated.name = name || null;
    }
    if (parsed.body.saved !== undefined) {
      updated.saved = Boolean(parsed.body.saved);
      // Saving is explicit user consent to persist; un-saving restores the TTL.
      updated.temporary = !updated.saved;
      updated.expiresAt = updated.saved ? null : new Date(Date.now() + screenshotTtlHours() * 3600_000).toISOString();
    }
    await store.updateScreenshot(updated);
    await audit(auth.user, updated.saved ? 'screenshot.save' : 'screenshot.update', 'screenshot', updated.id, {
      name: updated.name,
      saved: updated.saved,
    });
    return json({ screenshot: updated });
  } catch (e) {
    return serverError(e, 'update screenshot');
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { shot, error } = await loadOwned(id, auth.user.id);
    if (error || !shot) return error ?? notFound('Screenshot');
    if (shot.kind === 'capture' && !shot.saved) {
      return badRequest(
        'Baseline captures belong to the scan record. Save it first to keep a copy, or delete the project to remove everything.',
      );
    }
    const store = getStore();
    await deleteObject(shot.storageKey);
    if (shot.thumbKey) await deleteObject(shot.thumbKey);
    await store.deleteScreenshot(shot.id);
    await audit(auth.user, 'screenshot.delete', 'screenshot', shot.id, { kind: shot.kind });
    return json({ ok: true });
  } catch (e) {
    return serverError(e, 'delete screenshot');
  }
}

/** Convert this screenshot to another format, or crop a region — returns new artefacts. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const { shot, error } = await loadOwned(id, auth.user.id);
    if (error || !shot) return error ?? notFound('Screenshot');

    const parsed = await readJson<{
      action?: 'convert' | 'region';
      format?: ImageFormat;
      region?: { x: number; y: number; width: number; height: number };
    }>(request);
    if (!parsed.ok) return parsed.error;
    const action = parsed.body.action || 'convert';
    const store = getStore();

    if (action === 'convert') {
      const format = parsed.body.format;
      if (!format || !SUPPORTED_FORMATS.includes(format)) {
        return badRequest(`Unsupported format. Supported: ${SUPPORTED_FORMATS.join(', ')}.`);
      }
      const buf = await getObject(shot.storageKey);
      if (!buf) return notFound('Screenshot object');
      const out = await convert(buf, format, 90);
      const key = `processed/${shot.scanId || shot.pageId}/${shot.id}-${Date.now()}.${format === 'jpeg' ? 'jpg' : format}`;
      await putObject(key, out);
      const info = await inspectImage(out);
      const created = await store.addScreenshot({
        ...shot,
        id: uid(),
        storageKey: key,
        thumbKey: null,
        format,
        width: info?.width ?? shot.width,
        height: info?.height ?? shot.height,
        checksum: checksum(out),
        kind: shot.kind,
        parentScreenshotId: shot.id,
        name: `${shot.name || shot.kind}.${format === 'jpeg' ? 'jpg' : format}`,
        createdAt: nowIso(),
        temporary: true,
        saved: false,
        expiresAt: new Date(Date.now() + screenshotTtlHours() * 3600_000).toISOString(),
        url: '',
        metadata: { ...(shot.metadata || {}), convertedFrom: shot.id, format, bytes: out.length },
      });
      await store.updateScreenshot({ ...created, url: `/api/screenshots/${created.id}/image` });
      await audit(auth.user, 'screenshot.convert', 'screenshot', created.id, { format, bytes: out.length });
      return json({ screenshot: { ...created, url: `/api/screenshots/${created.id}/image` }, bytes: out.length }, { status: 201 });
    }

    if (action === 'region') {
      const region = parsed.body.region;
      if (
        !region ||
        typeof region.x !== 'number' ||
        typeof region.y !== 'number' ||
        typeof region.width !== 'number' ||
        typeof region.height !== 'number'
      ) {
        return badRequest('A region with numeric x, y, width and height is required.');
      }
      if (region.width < 4 || region.height < 4) return badRequest('Region must be at least 4×4 CSS pixels.');
      const projectId = await resolveProjectId(shot, auth.user.id);
      const job = await enqueueJob({
        type: 'section-extraction',
        ownerId: auth.user.id,
        projectId,
        scanId: shot.scanId,
        payload: { screenshotId: shot.id, region },
        priority: 5,
        idempotencyKey: `region:${shot.id}:${Math.round(region.x)}-${Math.round(region.y)}-${Math.round(region.width)}-${Math.round(region.height)}`,
      });
      return json({ jobId: job.id, status: job.status }, { status: 202 });
    }

    return badRequest(`Unknown action "${action}". Supported: convert, region.`);
  } catch (e) {
    return serverError(e, 'screenshot action');
  }
}
