import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { aiStatus } from '@/lib/ai';
import { queueStats } from '@/lib/queue';
import { scanLimits } from '@/lib/scanner';
import { formatCap } from '@/lib/plans';
import { Panel, Stat, Chip, InfoNote, EmptyState } from '@/components/ui';
import { IconGauge, IconSpark, IconScan, IconImage, IconExport } from '@/components/icons';

export const metadata: Metadata = { title: 'Usage & quotas' };
export const dynamic = 'force-dynamic';

export default async function UsagePage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');

  const store = getStore();
  const [usage, projects] = await Promise.all([store.listUsage(user.id), store.listProjects(user.id)]);

  let scans = 0,
    captured = 0,
    failed = 0,
    blocked = 0,
    skipped = 0,
    temporary = 0,
    saved = 0,
    exportsCount = 0;
  const activeScans: { id: string; status: string; url: string; projectId: string }[] = [];
  for (const project of projects) {
    exportsCount += (await store.listExports(project.id)).length;
    for (const s of await store.listScans(project.id, user.id)) {
      scans++;
      captured += s.progress.captured;
      failed += s.progress.failed;
      blocked += s.progress.blocked;
      skipped += s.progress.skipped;
      if (['queued', 'discovering', 'capturing', 'analysing'].includes(s.status)) {
        activeScans.push({ id: s.id, status: s.status, url: s.sourceUrl, projectId: project.id });
      }
      for (const shot of await store.listScreenshots(s.id)) {
        if (shot.saved) saved++;
        else if (shot.temporary) temporary++;
      }
    }
  }

  const byModel = usage.reduce<Record<string, { requests: number; units: number; cost: number }>>((acc, u) => {
    const key = u.provider ? `${u.provider}/${u.model}` : 'local (no model)';
    acc[key] = acc[key] || { requests: 0, units: 0, cost: 0 };
    acc[key].requests++;
    acc[key].units += u.units;
    acc[key].cost += u.estimatedCost;
    return acc;
  }, {});
  const totalCost = usage.reduce((s, u) => s + u.estimatedCost, 0);
  const totalUnits = usage.reduce((s, u) => s + u.units, 0);
  const ai = aiStatus();
  const queue = queueStats();
  const limits = scanLimits();

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Usage & quotas</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">What this deployment actually consumed</h1>
          <p className="max-w-2xl text-sm text-2">
            Counters come from the live store, not from a marketing dashboard. Limits are enforced in code and reported when hit — free tiers have real
            ceilings, and Veyra does not promise unlimited scanning, AI requests or browser execution.
          </p>
        </div>
        <Link href="/settings" className="btn btn-secondary btn-sm">
          <IconGauge size={14} /> Settings
        </Link>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat
          label="AI requests"
          value={usage.length}
          tone={ai.configured ? 'ok' : 'warn'}
          hint={ai.configured ? `${totalUnits} token units` : 'no model configured'}
        />
        <Stat label="Estimated cost" value={`$${totalCost.toFixed(4)}`} hint="USD, from configured per-1k prices" />
        <Stat
          label="Scans"
          value={scans}
          hint={`${activeScans.length} active of ${formatCap(limits.maxActiveScans)} allowed`}
          tone={limits.maxActiveScans > 0 && activeScans.length >= limits.maxActiveScans ? 'warn' : undefined}
        />
        <Stat label="Captures" value={captured} tone="ok" hint={`${failed} failed · ${blocked} blocked`} />
        <Stat label="Screenshots" value={temporary + saved} hint={`${saved} saved · ${temporary} temporary (${limits.screenshotTtlHours}h)`} />
        <Stat label="Exports" value={exportsCount} hint={`files kept ${limits.exportTtlHours}h`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconSpark size={14} /> AI usage by model
            </span>
          }
        >
          {usage.length === 0 ? (
            <EmptyState
              icon={<IconSpark size={24} />}
              title="No model calls yet"
              body={
                ai.configured
                  ? 'Run an audit with AI narrative or ask the assistant for a redesign — each call is recorded with tokens and estimated cost.'
                  : 'No provider is configured, so nothing has been billed. Deterministic analysis still runs and costs nothing.'
              }
            />
          ) : (
            <div className="flex flex-col gap-2.5">
              <ul className="flex flex-col gap-1.5">
                {Object.entries(byModel).map(([model, v]) => (
                  <li key={model} className="flex flex-wrap items-center gap-1.5 rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                    <span className="mono text-xs">{model}</span>
                    <Chip>{v.requests} request(s)</Chip>
                    <Chip>{v.units} units</Chip>
                    <span className="mono ml-auto text-[10px]">${v.cost.toFixed(6)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[10px] text-muted">
                Estimates use the per-1k-token prices declared in <span className="mono">VEYRA_AI_PROVIDERS</span>. Veyra adds no margin and does not resell
                model access; your provider invoice is authoritative.
              </p>
            </div>
          )}
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconScan size={14} /> Scanning load
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip>discovered→captured {captured}</Chip>
              <Chip>failed {failed}</Chip>
              <Chip>blocked {blocked}</Chip>
              <Chip>skipped {skipped}</Chip>
              <Chip>pages {projects.length} project(s)</Chip>
            </div>
            {activeScans.length ? (
              <ul className="flex flex-col gap-1.5">
                {activeScans.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-1.5 rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                    <Chip active>{s.status}</Chip>
                    <span className="mono truncate text-[10px]">{s.url}</span>
                    <Link href={`/projects/${s.projectId}/scan?scanId=${s.id}`} className="mono ml-auto shrink-0 text-[10px] underline">
                      open
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-2">
                No scans are running. Up to {formatCap(limits.maxActiveScans)} may run concurrently per user; beyond that a new scan is refused with a
                backpressure error rather than queued indefinitely.
              </p>
            )}
            <InfoNote>
              Per-scan ceilings: {formatCap(limits.maxPages)} pages and {formatCap(limits.maxCaptures)} capture tasks. A scan that hits a ceiling is marked{' '}
              <span className="mono">limitReached</span> and its result is labelled partial — never presented as complete.
            </InfoNote>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconImage size={14} /> Storage & retention
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip active>{saved} saved</Chip>
              <Chip>{temporary} temporary</Chip>
              <Chip>capture TTL {limits.screenshotTtlHours}h</Chip>
              <Chip>export TTL {limits.exportTtlHours}h</Chip>
            </div>
            <p className="text-xs text-2">
              Temporary captures are purged by the maintenance job (<span className="mono">purge_expired_screenshots()</span> in Postgres,
              <span className="mono"> POST /api/admin/maintenance</span> for the file backend). Objects and their records are removed together; the audit log
              keeps the fact that a purge happened.
            </p>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconExport size={14} /> Queue & worker capacity
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip active={queue.redisConfigured}>{queue.redisConfigured ? 'Redis / BullMQ' : 'in-process queue'}</Chip>
              <Chip>concurrency {queue.maxConcurrency}</Chip>
              <Chip>running {queue.running}</Chip>
              <Chip>waiting {queue.waiting}</Chip>
            </div>
            <p className="text-xs text-2">
              {queue.redisConfigured
                ? 'Jobs are durable in Redis with retries, exponential backoff, idempotency keys and a dead-letter path. Horizontal worker replicas share the queue.'
                : 'Without REDIS_URL the same job contract runs in-process: retries, backoff, idempotency keys and dead-lettering still apply, but jobs do not survive a restart and only this replica processes them. Set REDIS_URL to run the separate BullMQ worker pool.'}
            </p>
          </div>
        </Panel>
      </div>

      {usage.length ? (
        <Panel title="Recent model calls" dense>
          <div className="max-h-80 overflow-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Operation</th>
                  <th>Provider</th>
                  <th>Model</th>
                  <th>Units</th>
                  <th>Est. cost</th>
                </tr>
              </thead>
              <tbody>
                {usage.slice(0, 50).map((u) => (
                  <tr key={u.id}>
                    <td className="mono text-xs">{new Date(u.createdAt).toLocaleString()}</td>
                    <td className="mono text-xs">{u.operation}</td>
                    <td className="mono text-xs">{u.provider || '—'}</td>
                    <td className="mono text-xs">{u.model || '—'}</td>
                    <td className="mono text-xs">{u.units}</td>
                    <td className="mono text-xs">${u.estimatedCost.toFixed(6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
