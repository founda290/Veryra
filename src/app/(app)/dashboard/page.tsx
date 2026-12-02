import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore, supabaseConfigured } from '@/lib/store';
import { aiStatus } from '@/lib/ai';
import { queueStats } from '@/lib/queue';
import { DEVICE_PRESETS } from '@/lib/devices';
import { scanLimits } from '@/lib/scanner';
import { DashboardClient } from '@/components/DashboardClient';
import { EmptyState, ErrorNote, InfoNote } from '@/components/ui';
import { hostInfo } from '@/lib/runtime';
import { workerDispatchInfo } from '@/lib/worker-dispatch';
import { storageInfo } from '@/lib/storage';
import { IconScan, IconFolder, IconSpark, IconImage } from '@/components/icons';

export const metadata: Metadata = { title: 'Dashboard' };
export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');

  const store = getStore();
  const limits = scanLimits();
  const projects = await store.listProjects(user.id);
  const ai = aiStatus();
  const queue = queueStats();

  const recentProjects = projects.slice(0, 6);
  const recentScans: Awaited<ReturnType<typeof store.listScans>> = [];
  const openRecommendations: Awaited<ReturnType<typeof store.listProjectRecommendations>> = [];
  let savedAssets: Awaited<ReturnType<typeof store.listAssets>> = [];
  let temporaryScreenshots = 0;
  let activeScans = 0;

  for (const project of projects) {
    const scans = await store.listScans(project.id, user.id);
    for (const s of scans) {
      recentScans.push(s);
      if (['queued', 'discovering', 'capturing', 'analysing'].includes(s.status)) activeScans++;
      const shots = await store.listScreenshots(s.id);
      temporaryScreenshots += shots.filter((x) => x.temporary && !x.saved).length;
    }
    const recs = await store.listProjectRecommendations(project.id);
    openRecommendations.push(...recs.filter((r) => r.status === 'open'));
    savedAssets = [...savedAssets, ...(await store.listAssets(project.id))];
  }
  recentScans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  openRecommendations.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  savedAssets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const usage = await store.listUsage(user.id);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Workspace</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">{user.displayName ? `Welcome back, ${user.displayName}` : 'Dashboard'}</h1>
          <p className="text-sm text-2">
            Paste a public URL to scan it across {DEVICE_PRESETS.length} device presets, measure its design and redesign it in isolation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/projects" className="btn btn-secondary">
            <IconFolder size={15} /> Projects
          </Link>
          <Link href="/projects?new=1" className="btn btn-primary">
            <IconScan size={15} /> New scan
          </Link>
        </div>
      </header>

      <SystemBanner
        ai={ai}
        queue={queue}
        store={store.backend}
        supabaseConfigured={supabaseConfigured()}
        authMode={user.mode}
        host={hostInfo(store.backend, storageInfo().remote, workerDispatchInfo().configured)}
      />

      <DashboardClient
        limits={{
          maxActiveScansPerUser: limits.maxActiveScans,
          maxPagesPerScan: limits.maxPages,
          screenshotTtlHours: limits.screenshotTtlHours,
        }}
        stats={{
          projects: projects.length,
          scans: recentScans.length,
          activeScans,
          captured: recentScans.reduce((s, x) => s + x.progress.captured, 0),
          failed: recentScans.reduce((s, x) => s + x.progress.failed, 0),
          openFindings: openRecommendations.length,
          savedAssets: savedAssets.length,
          temporaryScreenshots,
          aiRequests: usage.length,
        }}
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section className="panel flex flex-col overflow-hidden">
          <header className="flex items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
            <h2 className="label">Recent projects</h2>
            <Link href="/projects" className="mono text-xs" style={{ color: 'var(--color-accent)' }}>
              View all
            </Link>
          </header>
          {recentProjects.length === 0 ? (
            <EmptyState
              icon={<IconFolder size={26} />}
              title="No projects yet"
              body="Create a project, then paste a public URL. Veyra discovers pages, captures them across devices and measures the design."
              action={
                <Link href="/projects?new=1" className="btn btn-primary">
                  <IconScan size={15} /> Create your first project
                </Link>
              }
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
              {recentProjects.map((p) => (
                <li key={p.id}>
                  <Link href={`/projects/${p.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-veyra-surface">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-md">{p.name}</span>
                      <span className="mono truncate text-xs text-muted">{p.description || 'No description'}</span>
                    </span>
                    <span className="mono shrink-0 text-xs text-muted">{new Date(p.updatedAt).toLocaleDateString()}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel flex flex-col overflow-hidden">
          <header className="flex items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
            <h2 className="label">Recent scans</h2>
            <span className="mono text-xs text-muted">{recentScans.length} total</span>
          </header>
          {recentScans.length === 0 ? (
            <EmptyState
              icon={<IconScan size={26} />}
              title="No scans yet"
              body="Scans appear here with honest progress: discovered, captured, failed and blocked pages are counted separately."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
              {recentScans.slice(0, 8).map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/projects/${s.projectId}/scan?scanId=${s.id}`}
                    className="flex flex-col gap-1 px-3 py-2.5 transition-colors hover:bg-veyra-surface"
                  >
                    <span className="mono truncate text-xs">{s.sourceUrl}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <span
                        className="mono"
                        style={{
                          color: s.status === 'completed' ? 'var(--color-success)' : s.status === 'failed' ? 'var(--color-error)' : 'var(--color-warning)',
                        }}
                      >
                        {s.status}
                      </span>
                      · {s.progress.captured}/{s.progress.total} captures
                      {s.progress.failed ? ` · ${s.progress.failed} failed` : ''}
                      {s.progress.blocked ? ` · ${s.progress.blocked} blocked` : ''}
                      {s.limitReached ? ' · partial (limit reached)' : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="panel flex flex-col overflow-hidden">
          <header className="flex items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
            <h2 className="label flex items-center gap-1.5">
              <IconSpark size={13} /> Outstanding findings
            </h2>
            <span className="mono text-xs text-muted">{openRecommendations.length} open</span>
          </header>
          {openRecommendations.length === 0 ? (
            <EmptyState
              icon={<IconSpark size={26} />}
              title="Nothing outstanding"
              body="Run an audit from a project workspace to generate measured findings with evidence and priorities."
            />
          ) : (
            <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
              {openRecommendations.slice(0, 6).map((r) => (
                <li key={r.id} className="flex flex-col gap-1 px-3 py-2.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="mono text-[10px] uppercase"
                      style={{
                        color: r.priority === 'critical' ? 'var(--color-error)' : r.priority === 'high' ? 'var(--color-warning)' : 'var(--color-text-muted)',
                      }}
                    >
                      {r.priority}
                    </span>
                    <span className="chip">{r.category}</span>
                    <span className="mono text-[10px] text-muted">{r.confidenceBasis}</span>
                  </span>
                  <span className="text-sm">{r.description}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel flex flex-col overflow-hidden">
          <header className="flex items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
            <h2 className="label flex items-center gap-1.5">
              <IconImage size={13} /> Saved screenshots
            </h2>
            <span className="mono text-xs text-muted">
              {savedAssets.length} saved · {temporaryScreenshots} temporary
            </span>
          </header>
          {savedAssets.length === 0 ? (
            <EmptyState
              icon={<IconImage size={26} />}
              title="Nothing saved yet"
              body={`Captures are temporary by default and expire after ${limits.screenshotTtlHours}h. Save one explicitly from the inspect workspace to keep it.`}
            />
          ) : (
            <ul className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3">
              {savedAssets.slice(0, 9).map((a) => (
                <li key={a.id} className="panel-raised overflow-hidden">
                  {/* Saved asset objects are served through the screenshot route via metadata. */}
                  <div className="flex aspect-video items-center justify-center" style={{ background: 'var(--color-bg)' }}>
                    <span className="mono text-[10px] text-muted">
                      {(a.metadata as { width?: number; height?: number }).width}×{(a.metadata as { width?: number; height?: number }).height}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5 px-2 py-1.5">
                    <span className="mono truncate text-[10px]">{String((a.metadata as { name?: string }).name || a.assetType)}</span>
                    <span className="mono truncate text-[10px] text-muted">{a.assetType}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function SystemBanner({
  ai,
  queue,
  store,
  supabaseConfigured,
  authMode,
  host,
}: {
  ai: ReturnType<typeof aiStatus>;
  queue: ReturnType<typeof queueStats>;
  store: string;
  supabaseConfigured: boolean;
  authMode: string;
  host: ReturnType<typeof hostInfo>;
}) {
  const notes: string[] = [];
  if (!supabaseConfigured) {
    notes.push(
      `Persistence: ${store} store (development). Configure NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to use Postgres with RLS — the schema is in supabase/migrations.`,
    );
  }
  if (authMode === 'local') {
    notes.push('Authentication: local single-identity mode. Configure Supabase Auth for multi-user accounts, email verification and recovery.');
  }
  if (!ai.configured) {
    notes.push(
      'AI: no operator provider configured. Measured analysis, capture, comparison and export all work; conversational instructions use the deterministic parser. Operators can add a provider via AI_* env vars, or each user can paste their own key in Settings → Bring your own key — see AI-ORCHESTRATION.md.',
    );
  }
  if (!queue.redisConfigured) {
    notes.push(
      'Queue: in-process mode with the same durable job contract — the normal posture on serverless, where browser jobs are drained by the external worker. Set REDIS_URL only for a separate BullMQ worker pool.',
    );
  }
  if (!host.browserPossibleOnHost) {
    const dispatch = workerDispatchInfo();
    if (dispatch.configured) {
      notes.push(`Capture: browser jobs run on the external worker (auto-dispatch: ${dispatch.repo}@${dispatch.ref}).`);
    }
  }
  if (!notes.length && !host.warnings.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {/* Host-level facts come first: on a serverless deploy these are the ones
          that cost data (ephemeral disk) or a whole feature (no browser). */}
      {host.warnings.map((w) => (
        <ErrorNote key={w}>{`This host (${host.platform}): ${w}`}</ErrorNote>
      ))}
      {notes.map((n) => (
        <InfoNote key={n}>{n}</InfoNote>
      ))}
    </div>
  );
}
