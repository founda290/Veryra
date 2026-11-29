import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { PagesClient } from '@/components/PagesClient';
import { DEVICE_PRESETS } from '@/lib/devices';

export const metadata: Metadata = { title: 'Pages' };
export const dynamic = 'force-dynamic';

export default async function PagesPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ scanId?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { projectId } = await params;
  const sp = await searchParams;
  const store = getStore();
  const project = await store.getProject(projectId, user.id);
  if (!project) notFound();

  const scans = await store.listScans(projectId, user.id);
  const scan = scans.find((s) => s.id === sp.scanId) || scans.find((s) => s.status === 'completed') || scans[0] || null;
  const pages = scan ? await store.listPages(scan.id) : [];
  const tasks = scan ? await store.listTasks(scan.id) : [];
  const screenshots = scan ? await store.listScreenshots(scan.id) : [];
  const profiles = await Promise.all(pages.map(async (p) => ({ pageId: p.id, hasProfile: Boolean(await store.getProfile(p.id)) })));
  const sections = await Promise.all(pages.map(async (p) => ({ pageId: p.id, count: (await store.listSections(p.id)).length })));
  const recommendations = await store.listProjectRecommendations(projectId);

  return (
    <PagesClient
      projectId={projectId}
      projectName={project.name}
      devices={DEVICE_PRESETS}
      scans={scans.map((s) => ({ id: s.id, sourceUrl: s.sourceUrl, status: s.status, createdAt: s.createdAt, config: s.config, progress: s.progress }))}
      activeScanId={scan?.id ?? null}
      pages={pages}
      tasks={tasks.map((t) => ({
        id: t.id,
        pageId: t.pageId,
        devicePreset: t.devicePreset,
        browserEngine: t.browserEngine,
        captureType: t.captureType,
        status: t.status,
        attempts: t.attempts,
        error: t.error,
        completedAt: t.completedAt,
      }))}
      screenshots={screenshots.map((s) => ({
        id: s.id,
        pageId: s.pageId,
        kind: s.kind,
        devicePreset: s.devicePreset,
        captureType: s.captureType,
        width: s.width,
        height: s.height,
        saved: s.saved,
        temporary: s.temporary,
      }))}
      profiles={profiles}
      sectionCounts={sections}
      findingCounts={pages.map((p) => ({ pageId: p.id, count: recommendations.filter((r) => r.pageId === p.id).length }))}
    />
  );
}
