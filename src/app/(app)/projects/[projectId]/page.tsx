import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { ProjectOverviewClient } from '@/components/ProjectOverviewClient';

export const metadata: Metadata = { title: 'Project overview' };
export const dynamic = 'force-dynamic';

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { projectId } = await params;
  const store = getStore();
  const project = await store.getProject(projectId, user.id);
  if (!project) notFound();

  const [scans, audits, variations, exports_, assets] = await Promise.all([
    store.listScans(projectId, user.id),
    store.listAudits(projectId),
    store.listVariations(projectId),
    store.listExports(projectId),
    store.listAssets(projectId),
  ]);
  const recommendations = await store.listProjectRecommendations(projectId);
  const pages = scans.length ? await store.listPages(scans[0].id) : [];
  const screenshots = scans.length ? await store.listScreenshots(scans[0].id) : [];

  return (
    <ProjectOverviewClient
      project={project}
      scans={scans}
      pages={pages.map((p) => ({
        id: p.id,
        url: p.url,
        status: p.status,
        depth: p.depth,
        discoverySource: p.discoverySource,
        title: p.title,
        httpStatus: p.httpStatus,
        errorCode: p.errorCode,
      }))}
      captures={screenshots
        .filter((s) => s.kind === 'capture')
        .map((s) => ({
          id: s.id,
          pageId: s.pageId,
          devicePreset: s.devicePreset,
          browserEngine: s.browserEngine,
          width: s.width,
          height: s.height,
          url: s.url,
          thumbUrl: s.thumbKey ? `${s.url}?thumb=1` : s.url,
          saved: s.saved,
          temporary: s.temporary,
          expiresAt: s.expiresAt,
          name: s.name,
          title: s.title,
        }))}
      sections={screenshots
        .filter((s) => s.kind === 'section')
        .map((s) => ({ id: s.id, pageId: s.pageId, name: s.name, url: s.url, width: s.width, height: s.height }))}
      recommendations={recommendations.map((r) => ({
        id: r.id,
        pageId: r.pageId,
        category: r.category,
        priority: r.priority,
        description: r.description,
        status: r.status,
        confidence: r.confidence,
        confidenceBasis: r.confidenceBasis,
      }))}
      audits={audits.map((a) => ({
        id: a.id,
        pageId: a.pageId,
        scope: a.scope,
        category: a.category,
        status: a.status,
        summary: a.summary,
        aiEnhanced: a.aiEnhanced,
        aiModel: a.aiModel,
        createdAt: a.createdAt,
      }))}
      variations={variations.map((v) => ({
        id: v.id,
        pageId: v.pageId,
        name: v.name,
        direction: v.direction,
        status: v.status,
        revision: v.revision,
        origin: v.origin,
        previewScreenshotId: v.previewScreenshotId,
        updatedAt: v.updatedAt,
      }))}
      exportsList={exports_.map((e) => ({
        id: e.id,
        exportType: e.exportType,
        status: e.status,
        fileName: e.fileName,
        bytes: e.bytes,
        createdAt: e.createdAt,
        expiresAt: e.expiresAt,
        error: e.error,
      }))}
      assets={assets.map((a) => ({ id: a.id, assetType: a.assetType, metadata: a.metadata, createdAt: a.createdAt }))}
    />
  );
}
