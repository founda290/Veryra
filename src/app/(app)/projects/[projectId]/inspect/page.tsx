import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { InspectWorkspace } from '@/components/InspectWorkspace';
import { DEVICE_PRESETS } from '@/lib/devices';
import { screenshotTtlHours } from '@/lib/scanner';

export const metadata: Metadata = { title: 'Inspect' };
export const dynamic = 'force-dynamic';

export default async function InspectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ scanId?: string; pageId?: string; screenshotId?: string; device?: string }>;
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
  const screenshots = scan ? await store.listScreenshots(scan.id) : [];
  const selectedPage =
    pages.find((p) => p.id === sp.pageId) ||
    pages.find((p) => screenshots.some((s) => s.id === sp.screenshotId && s.pageId === p.id)) ||
    pages.find((p) => p.status === 'captured') ||
    pages[0] ||
    null;

  const sections = selectedPage ? await store.listSections(selectedPage.id) : [];
  const profile = selectedPage ? await store.getProfile(selectedPage.id) : null;
  const recommendations = await store.listProjectRecommendations(projectId);
  const audits = await store.listAudits(projectId);
  const variations = await store.listVariations(projectId);
  const assets = await store.listAssets(projectId);

  return (
    <InspectWorkspace
      projectId={projectId}
      projectName={project.name}
      devices={DEVICE_PRESETS}
      ttlHours={screenshotTtlHours()}
      scans={scans}
      activeScanId={scan?.id ?? null}
      pages={pages}
      selectedPageId={selectedPage?.id ?? null}
      screenshots={screenshots}
      sections={sections}
      profile={profile}
      recommendations={recommendations}
      audits={audits}
      variations={variations}
      assets={assets}
      initialScreenshotId={sp.screenshotId ?? null}
      initialDevice={sp.device ?? null}
    />
  );
}
