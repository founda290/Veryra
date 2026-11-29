import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { ExportsClient } from '@/components/ExportsClient';
import { EXPORT_TTL_HOURS } from '@/lib/exports';
import { SUPPORTED_FORMATS } from '@/lib/image';

export const metadata: Metadata = { title: 'Exports' };
export const dynamic = 'force-dynamic';

export default async function ExportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ variationId?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { projectId } = await params;
  const sp = await searchParams;
  const store = getStore();
  const project = await store.getProject(projectId, user.id);
  if (!project) notFound();

  const [scans, variations, exports_, assets] = await Promise.all([
    store.listScans(projectId, user.id),
    store.listVariations(projectId),
    store.listExports(projectId),
    store.listAssets(projectId),
  ]);
  const pages = scans.length ? await store.listPages(scans[0].id) : [];
  const screenshots = scans.length ? await store.listScreenshots(scans[0].id) : [];

  return (
    <ExportsClient
      projectId={projectId}
      projectName={project.name}
      projectDescription={project.description}
      ttlHours={EXPORT_TTL_HOURS}
      imageFormats={SUPPORTED_FORMATS}
      scans={scans.map((s) => ({ id: s.id, sourceUrl: s.sourceUrl, status: s.status, createdAt: s.createdAt }))}
      pages={pages.map((p) => ({ id: p.id, url: p.url, status: p.status, title: p.title }))}
      variations={variations.map((v) => ({ id: v.id, name: v.name, direction: v.direction, status: v.status, revision: v.revision, pageId: v.pageId }))}
      screenshots={screenshots.map((s) => ({
        id: s.id,
        pageId: s.pageId,
        kind: s.kind,
        devicePreset: s.devicePreset,
        captureType: s.captureType,
        width: s.width,
        height: s.height,
        saved: s.saved,
        name: s.name,
        createdAt: s.createdAt,
      }))}
      assets={assets.map((a) => ({ id: a.id, assetType: a.assetType, metadata: a.metadata, createdAt: a.createdAt }))}
      exportsList={exports_}
      initialVariationId={sp.variationId ?? null}
    />
  );
}
