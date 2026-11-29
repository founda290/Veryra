import { getStore, uid, nowIso } from '@/lib/store';
import { audit, badRequest, guardRate, json, readJson, requireUserOr401, serverError } from '@/lib/api';
import type { Project } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const store = getStore();
    const projects = await store.listProjects(auth.user.id);
    const withStats = await Promise.all(
      projects.map(async (p) => {
        const scans = await store.listScans(p.id, auth.user.id);
        const latest = scans[0] ?? null;
        return {
          ...p,
          stats: {
            scans: scans.length,
            lastScanStatus: latest?.status ?? null,
            lastScanAt: latest?.completedAt ?? latest?.createdAt ?? null,
            pagesCaptured: scans.reduce((sum, s) => sum + s.progress.captured, 0),
          },
        };
      }),
    );
    return json({ projects: withStats });
  } catch (e) {
    return serverError(e, 'list projects');
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const limited = guardRate(auth.user, 'create-project', 20, 60_000);
    if (limited) return limited;

    const parsed = await readJson<{ name?: string; description?: string; url?: string }>(request);
    if (!parsed.ok) return parsed.error;
    const name = (parsed.body.name || '').trim();
    if (!name) return badRequest('A project name is required.');
    if (name.length > 120) return badRequest('Project name must be 120 characters or fewer.');

    const store = getStore();
    const project: Project = {
      id: uid(),
      ownerId: auth.user.id,
      name,
      description: (parsed.body.description || '').slice(0, 600),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    await store.createProject(project);
    await audit(auth.user, 'project.create', 'project', project.id, { name });

    // Optional convenience: start a scan immediately when a URL is supplied.
    let scan = null;
    if (parsed.body.url?.trim()) {
      const { startScan } = await import('@/lib/scanner');
      const result = await startScan({ ownerId: auth.user.id, projectId: project.id, url: parsed.body.url.trim() });
      scan = result.ok ? result.scan : { error: result.error, code: result.code };
    }
    return json({ project, scan }, { status: 201 });
  } catch (e) {
    return serverError(e, 'create project');
  }
}
