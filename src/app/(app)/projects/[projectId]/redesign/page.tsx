import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { aiStatus } from '@/lib/ai';
import { RedesignWorkspace } from '@/components/RedesignWorkspace';
import { DEVICE_PRESETS } from '@/lib/devices';
import { OPERATION_TYPES } from '@/lib/operations';

export const metadata: Metadata = { title: 'Redesign lab' };
export const dynamic = 'force-dynamic';

export default async function RedesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ variationId?: string; pageId?: string; screenshotId?: string; sectionId?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { projectId } = await params;
  const sp = await searchParams;
  const store = getStore();
  const project = await store.getProject(projectId, user.id);
  if (!project) notFound();

  const scans = await store.listScans(projectId, user.id);
  const variations = await store.listVariations(projectId);
  const selected = variations.find((v) => v.id === sp.variationId) || variations[0] || null;
  const pages = scans.length ? await store.listPages(scans[0].id) : [];
  const pageId = sp.pageId || selected?.pageId || pages.find((p) => p.status === 'captured')?.id || pages[0]?.id || null;
  const page = pages.find((p) => p.id === pageId) || null;

  const screenshots = page ? (await store.listScreenshots(page.scanId)).filter((s) => s.pageId === page.id) : [];
  const sections = page ? await store.listSections(page.id) : [];
  const profile = page ? await store.getProfile(page.id) : null;
  const recommendations = await store.listProjectRecommendations(projectId);
  const operations = selected ? await store.listOperations(selected.id) : [];
  const htmlSnapshot = page ? await store.getHtmlSnapshot(page.id) : null;
  const variationOps = await Promise.all(variations.map(async (v) => ({ id: v.id, count: (await store.listOperations(v.id)).length })));

  return (
    <RedesignWorkspace
      projectId={projectId}
      projectName={project.name}
      devices={DEVICE_PRESETS}
      operationTypes={[...OPERATION_TYPES]}
      ai={aiStatus()}
      pages={pages}
      selectedPageId={pageId}
      page={page}
      baselineCaptures={screenshots.filter((s) => s.kind === 'capture')}
      previews={screenshots.filter((s) => s.kind === 'preview')}
      sections={sections}
      profile={profile}
      recommendations={recommendations.filter((r) => !pageId || r.pageId === pageId)}
      variations={variations}
      variationOperationCounts={variationOps}
      selectedVariationId={selected?.id ?? null}
      operations={operations}
      initialSectionId={sp.sectionId ?? null}
      hasHtmlSnapshot={Boolean(htmlSnapshot)}
    />
  );
}
