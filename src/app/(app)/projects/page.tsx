import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { ProjectsClient } from '@/components/ProjectsClient';

export const metadata: Metadata = { title: 'Projects' };
export const dynamic = 'force-dynamic';

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { new: wantsNew } = await searchParams;

  const store = getStore();
  const projects = await store.listProjects(user.id);
  const detailed = await Promise.all(
    projects.map(async (p) => {
      const scans = await store.listScans(p.id, user.id);
      const recommendations = await store.listProjectRecommendations(p.id);
      const variations = await store.listVariations(p.id);
      const assets = await store.listAssets(p.id);
      const latest = scans[0] ?? null;
      return {
        project: p,
        latestScan: latest
          ? {
              id: latest.id,
              status: latest.status,
              sourceUrl: latest.sourceUrl,
              progress: latest.progress,
              limitReached: latest.limitReached,
              completedAt: latest.completedAt,
              createdAt: latest.createdAt,
            }
          : null,
        stats: {
          scans: scans.length,
          captured: scans.reduce((s, x) => s + x.progress.captured, 0),
          failed: scans.reduce((s, x) => s + x.progress.failed, 0),
          openFindings: recommendations.filter((r) => r.status === 'open').length,
          acceptedFindings: recommendations.filter((r) => r.status === 'accepted').length,
          variations: variations.length,
          assets: assets.length,
        },
      };
    }),
  );

  return <ProjectsClient items={detailed} autoOpenNew={wantsNew === '1'} />;
}
