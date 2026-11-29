import { getStore, nowIso } from '@/lib/store';
import { deleteObject } from '@/lib/storage';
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

    const [scans, audits, variations, exports_, assets] = await Promise.all([
      store.listScans(projectId, auth.user.id),
      store.listAudits(projectId),
      store.listVariations(projectId),
      store.listExports(projectId),
      store.listAssets(projectId),
    ]);
    const recommendations = await store.listProjectRecommendations(projectId);
    const latest = scans[0] ?? null;
    let pages: Awaited<ReturnType<typeof store.listPages>> = [];
    let screenshots: Awaited<ReturnType<typeof store.listScreenshots>> = [];
    if (latest) {
      pages = await store.listPages(latest.id);
      screenshots = await store.listScreenshots(latest.id);
    }

    return json({
      project,
      scans,
      latestScan: latest,
      pages: latest ? pages : [],
      screenshots: latest ? screenshots.filter((s) => s.kind === 'capture' || s.kind === 'preview') : [],
      audits: audits.slice(0, 20),
      recommendations: {
        total: recommendations.length,
        open: recommendations.filter((r) => r.status === 'open').length,
        accepted: recommendations.filter((r) => r.status === 'accepted').length,
        byPriority: recommendations.reduce<Record<string, number>>((acc, r) => {
          acc[r.priority] = (acc[r.priority] || 0) + 1;
          return acc;
        }, {}),
      },
      variations,
      exports: exports_.slice(0, 20),
      assets: assets.slice(0, 40),
    });
  } catch (e) {
    return serverError(e, 'get project');
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const parsed = await readJson<{ name?: string; description?: string }>(request);
    if (!parsed.ok) return parsed.error;
    const name = parsed.body.name !== undefined ? String(parsed.body.name).trim() : project.name;
    if (!name) return badRequest('Project name cannot be empty.');
    if (name.length > 120) return badRequest('Project name must be 120 characters or fewer.');

    const updated = {
      ...project,
      name,
      description: parsed.body.description !== undefined ? String(parsed.body.description).slice(0, 600) : project.description,
      updatedAt: nowIso(),
    };
    await store.updateProject(updated);
    await audit(auth.user, 'project.update', 'project', project.id, { name });
    return json({ project: updated });
  } catch (e) {
    return serverError(e, 'update project');
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    // Remove stored objects before the rows that reference them.
    const scans = await store.listScans(projectId, auth.user.id);
    let objects = 0;
    for (const scan of scans) {
      for (const shot of await store.listScreenshots(scan.id)) {
        await deleteObject(shot.storageKey);
        if (shot.thumbKey) await deleteObject(shot.thumbKey);
        objects++;
      }
    }
    for (const exp of await store.listExports(projectId)) {
      if (exp.storageKey) {
        await deleteObject(exp.storageKey);
        objects++;
      }
    }
    await store.deleteProject(projectId, auth.user.id);
    await audit(auth.user, 'project.delete', 'project', projectId, { removedObjects: objects });
    return json({ ok: true, removedObjects: objects });
  } catch (e) {
    return serverError(e, 'delete project');
  }
}
