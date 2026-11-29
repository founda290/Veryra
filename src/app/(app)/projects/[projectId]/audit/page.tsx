import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { aiStatus } from '@/lib/ai';
import { AuditWorkspace } from '@/components/AuditWorkspace';
import { DEVICE_PRESETS } from '@/lib/devices';

export const metadata: Metadata = { title: 'Audit' };
export const dynamic = 'force-dynamic';

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ pageId?: string; scanId?: string }>;
}) {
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
  const audits = await store.listAudits(projectId);
  const recommendations = await store.listProjectRecommendations(projectId);
  const variations = await store.listVariations(projectId);
  const screenshots = scan ? await store.listScreenshots(scan.id) : [];
  const profiles = await Promise.all(pages.map(async (p) => ({ pageId: p.id, profile: await store.getProfile(p.id) })));

  return (
    <AuditWorkspace
      projectId={projectId}
      projectName={project.name}
      devices={DEVICE_PRESETS}
      ai={aiStatus()}
      scans={scans}
      activeScanId={scan?.id ?? null}
      pages={pages}
      selectedPageId={sp.pageId ?? (pages.find((p) => p.status === 'captured')?.id || pages[0]?.id || null)}
      audits={audits}
      recommendations={recommendations}
      variations={variations}
      screenshots={screenshots}
      profiles={profiles.filter((p): p is { pageId: string; profile: NonNullable<typeof p.profile> } => Boolean(p.profile))}
    />
  );
}
