import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { ScanClient } from '@/components/ScanClient';
import { DEVICE_PRESETS } from '@/lib/devices';
import { MAX_PAGES_PER_SCAN, MAX_CAPTURES_PER_SCAN, MAX_ACTIVE_SCANS_PER_USER, TEMP_TTL_HOURS } from '@/lib/scanner';

export const metadata: Metadata = { title: 'Scan' };
export const dynamic = 'force-dynamic';

export default async function ScanPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ scanId?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { projectId } = await params;
  const { scanId } = await searchParams;
  const store = getStore();
  const project = await store.getProject(projectId, user.id);
  if (!project) notFound();

  const scans = await store.listScans(projectId, user.id);
  const active = scans.find((s) => s.id === scanId) || scans[0] || null;
  const pages = active ? await store.listPages(active.id) : [];
  const tasks = active ? await store.listTasks(active.id) : [];

  return (
    <ScanClient
      projectId={projectId}
      projectName={project.name}
      devices={DEVICE_PRESETS}
      limits={{
        maxPagesPerScan: MAX_PAGES_PER_SCAN,
        maxCapturesPerScan: MAX_CAPTURES_PER_SCAN,
        maxActiveScansPerUser: MAX_ACTIVE_SCANS_PER_USER,
        screenshotTtlHours: TEMP_TTL_HOURS,
      }}
      scans={scans.map((s) => ({
        id: s.id,
        sourceUrl: s.sourceUrl,
        status: s.status,
        limitReached: s.limitReached,
        errorSummary: s.errorSummary,
        notes: s.notes,
        createdAt: s.createdAt,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        progress: s.progress,
        config: s.config,
      }))}
      activeScan={active}
      pages={pages.map((p) => ({
        id: p.id,
        url: p.url,
        status: p.status,
        depth: p.depth,
        discoverySource: p.discoverySource,
        errorCode: p.errorCode,
        title: p.title,
        httpStatus: p.httpStatus,
        finalUrl: p.finalUrl,
      }))}
      tasks={tasks.map((t) => ({
        id: t.id,
        pageId: t.pageId,
        browserEngine: t.browserEngine,
        devicePreset: t.devicePreset,
        captureType: t.captureType,
        status: t.status,
        attempts: t.attempts,
        error: t.error,
        completedAt: t.completedAt,
        viewportWidth: t.viewportWidth,
        viewportHeight: t.viewportHeight,
        deviceScaleFactor: t.deviceScaleFactor,
      }))}
    />
  );
}
