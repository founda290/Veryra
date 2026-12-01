'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Chip, Dialog, EmptyState, ErrorNote, Field, InfoNote, Input, Panel, ProgressBar, Select, Stat, StatusPill, timeAgo, useToast } from './ui';
import { IconLayers, IconSearch, IconScan, IconImage, IconSpark, IconSliders, IconRefresh, IconAlert, IconExternal } from './icons';
import type { DevicePreset } from '@/lib/devices';
import type { DiscoveredPage, ScanConfig } from '@/lib/types';

interface TaskRow {
  id: string;
  pageId: string;
  devicePreset: string;
  browserEngine: string;
  captureType: string;
  status: string;
  attempts: number;
  error: string | null;
  completedAt: string | null;
}

const SOURCES = ['seed', 'sitemap', 'link', 'custom'] as const;
const STATUSES = ['discovered', 'queued', 'processing', 'captured', 'failed', 'skipped', 'blocked'] as const;

export function PagesClient({
  projectId,
  projectName,
  devices,
  scans,
  activeScanId,
  pages,
  tasks,
  screenshots,
  profiles,
  sectionCounts,
  findingCounts,
}: {
  projectId: string;
  projectName: string;
  devices: DevicePreset[];
  scans: {
    id: string;
    sourceUrl: string;
    status: string;
    createdAt: string;
    config: ScanConfig;
    progress: { discovered: number; queued: number; captured: number; failed: number; blocked: number; skipped: number; total: number };
  }[];
  activeScanId: string | null;
  pages: DiscoveredPage[];
  tasks: TaskRow[];
  screenshots: {
    id: string;
    pageId: string;
    kind: string;
    devicePreset: string;
    captureType: string;
    width: number;
    height: number;
    saved: boolean;
    temporary: boolean;
  }[];
  profiles: { pageId: string; hasProfile: boolean }[];
  sectionCounts: { pageId: string; count: number }[];
  findingCounts: { pageId: string; count: number }[];
}) {
  const router = useRouter();
  const { push } = useToast();

  const [scanId, setScanId] = useState(activeScanId);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [recaptureFor, setRecaptureFor] = useState<DiscoveredPage | null>(null);
  const [rcDevices, setRcDevices] = useState<string[]>(['desktop-1440', 'mobile-390']);
  const [rcEngines, setRcEngines] = useState<string[]>(['chromium']);
  const [rcTypes, setRcTypes] = useState<string[]>(['full-page']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scan = scans.find((s) => s.id === scanId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pages.filter(
      (p) =>
        (!q || p.url.toLowerCase().includes(q) || (p.title || '').toLowerCase().includes(q)) &&
        (!statusFilter || p.status === statusFilter) &&
        (!sourceFilter || p.discoverySource === sourceFilter),
    );
  }, [pages, query, statusFilter, sourceFilter]);

  const stats = useMemo(
    () => ({
      captured: pages.filter((p) => p.status === 'captured').length,
      failed: pages.filter((p) => p.status === 'failed').length,
      blocked: pages.filter((p) => p.status === 'blocked').length,
      skipped: pages.filter((p) => p.status === 'skipped').length,
      pending: pages.filter((p) => ['discovered', 'queued', 'processing'].includes(p.status)).length,
      captures: screenshots.filter((s) => s.kind === 'capture').length,
      sections: sectionCounts.reduce((sum, s) => sum + s.count, 0),
      profiled: profiles.filter((p) => p.hasProfile).length,
      findings: findingCounts.reduce((sum, f) => sum + f.count, 0),
      failedTasks: tasks.filter((t) => t.status === 'failed').length,
    }),
    [pages, screenshots, sectionCounts, profiles, findingCounts, tasks],
  );

  async function recapture() {
    if (!recaptureFor) return;
    setError(null);
    // The dialog's confirm button is enabled, so an empty selection has to
    // explain itself rather than posting an unusable request.
    if (!rcDevices.length || !rcEngines.length || !rcTypes.length) {
      setError('Select at least one device, one engine and one capture type to re-capture.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/pages/${recaptureFor.id}/recapture`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ devices: rcDevices, engines: rcEngines, captureTypes: rcTypes }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Recapture failed (HTTP ${res.status})`);
      push(`${json.tasks?.length ?? 0} capture task(s) queued for ${recaptureFor.url}`, 'ok');
      setRecaptureFor(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Recapture failed.');
    } finally {
      setBusy(false);
    }
  }

  if (!scans.length) {
    return (
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
        <Panel>
          <EmptyState
            icon={<IconLayers size={28} />}
            title="No pages discovered yet"
            body="Pages come from a scan: the seed URL, its sitemap, robots.txt declarations and same-origin internal links, inside the configured page and depth limits."
            action={
              <Link href={`/projects/${projectId}/scan`} className="btn btn-primary">
                <IconScan size={15} /> Start a scan
              </Link>
            }
          />
        </Panel>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Pages</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Discovered pages</h1>
          <p className="max-w-2xl text-sm text-2">
            {projectName} · discovery is bounded by page and depth limits, robots.txt and the SSRF policy. Blocked and failed pages are listed with their
            reason, never hidden.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor="pages-scan" className="sr-only">
            Scan
          </label>
          <Select id="pages-scan" className="w-auto max-w-[300px]" value={scanId ?? ''} onChange={(e) => setScanId(e.target.value)}>
            {scans.map((s) => (
              <option key={s.id} value={s.id}>
                {s.status} · {s.sourceUrl.replace(/^https?:\/\//, '').slice(0, 34)} · {timeAgo(s.createdAt)}
              </option>
            ))}
          </Select>
          <Link href={`/projects/${projectId}/scan`} className="btn btn-secondary btn-sm">
            <IconScan size={13} /> New scan
          </Link>
        </div>
      </header>

      {error ? <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote> : null}

      {scan ? (
        <Panel dense>
          <div className="flex flex-col gap-2 p-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono truncate text-xs">{scan.sourceUrl}</span>
              <StatusPill status={scan.status} size="sm" />
              <span className="mono ml-auto text-[10px] text-muted">
                mode {scan.config.mode} · max {scan.config.maxPages} pages · depth {scan.config.maxDepth} · {scan.config.devices.length} device(s) ·{' '}
                {scan.config.engines.join(',')}
              </span>
            </div>
            <ProgressBar
              value={scan.progress.captured + scan.progress.failed}
              max={Math.max(1, scan.progress.total)}
              label={`${scan.progress.captured}/${scan.progress.total} capture tasks`}
            />
            <div className="flex flex-wrap gap-1.5 mono text-[10px] text-muted">
              <span>discovered {scan.progress.discovered}</span>
              <span>queued {scan.progress.queued ?? 0}</span>
              <span style={{ color: 'var(--color-success)' }}>captured {scan.progress.captured}</span>
              <span style={{ color: 'var(--color-error)' }}>failed {scan.progress.failed}</span>
              <span style={{ color: 'var(--color-warning)' }}>blocked {scan.progress.blocked}</span>
              <span>skipped {scan.progress.skipped}</span>
            </div>
          </div>
        </Panel>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Pages" value={pages.length} hint={`${stats.captured} captured`} />
        <Stat label="Pending" value={stats.pending} tone={stats.pending ? 'warn' : 'ok'} hint="discovered / queued / processing" />
        <Stat label="Failed" value={stats.failed} tone={stats.failed ? 'bad' : 'ok'} hint={`${stats.failedTasks} failed task(s)`} />
        <Stat label="Blocked" value={stats.blocked} tone={stats.blocked ? 'warn' : 'ok'} hint="robots.txt or policy" />
        <Stat label="Profiles" value={stats.profiled} hint={`${stats.sections} sections detected`} />
        <Stat label="Findings" value={stats.findings} hint="across all pages" />
      </div>

      {stats.blocked ? (
        <InfoNote tone="warn">
          {stats.blocked} page(s) were <strong>blocked</strong> — by robots.txt directives or by Veyra’s URL policy. Blocked pages are never captured, and no
          visual evidence exists for them.
        </InfoNote>
      ) : null}

      <Panel dense>
        <div className="flex flex-wrap items-center gap-2 p-2.5">
          <div className="relative min-w-[200px] flex-1">
            <IconSearch size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <label htmlFor="pages-search" className="sr-only">
              Search pages
            </label>
            <Input id="pages-search" className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by URL or title" />
          </div>
          <label htmlFor="pages-status" className="sr-only">
            Status filter
          </label>
          <Select id="pages-status" className="w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <label htmlFor="pages-source" className="sr-only">
            Discovery source filter
          </label>
          <Select id="pages-source" className="w-auto" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
            <option value="">All sources</option>
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <span className="mono text-[10px] text-muted">
            {filtered.length} of {pages.length}
          </span>
        </div>
      </Panel>

      {filtered.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<IconSearch size={24} />}
            title="No pages match those filters"
            body="Clear the search or filters to see the full discovery result."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('');
                  setSourceFilter('');
                }}
              >
                Clear filters
              </Button>
            }
          />
        </Panel>
      ) : (
        <Panel dense>
          <div className="max-h-[62vh] overflow-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Status</th>
                  <th>Depth</th>
                  <th>Source</th>
                  <th>HTTP</th>
                  <th>Captures</th>
                  <th>Sections</th>
                  <th>Profile</th>
                  <th>Findings</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const pageTasks = tasks.filter((t) => t.pageId === p.id);
                  const pageShots = screenshots.filter((s) => s.pageId === p.id && s.kind === 'capture');
                  const failed = pageTasks.filter((t) => t.status === 'failed');
                  return (
                    <tr key={p.id}>
                      <td className="max-w-[44ch]">
                        <span className="flex flex-col gap-0.5">
                          <Link
                            href={`/projects/${projectId}/inspect?pageId=${p.id}&scanId=${scanId ?? ''}`}
                            className="mono truncate text-xs hover:underline"
                            title={p.title || p.url}
                          >
                            {p.url}
                          </Link>
                          {p.title ? <span className="truncate text-[10px] text-muted">{p.title}</span> : null}
                          {p.finalUrl && p.finalUrl !== p.url ? (
                            <span className="mono flex items-center gap-1 truncate text-[10px]" style={{ color: 'var(--color-info)' }}>
                              <IconExternal size={9} /> redirected to {p.finalUrl}
                            </span>
                          ) : null}
                          {p.errorCode ? (
                            <span className="mono flex items-center gap-1 truncate text-[10px]" style={{ color: 'var(--color-error)' }}>
                              <IconAlert size={9} /> {p.errorCode}
                            </span>
                          ) : null}
                          {failed.length ? (
                            <span
                              className="mono truncate text-[10px]"
                              style={{ color: 'var(--color-error)' }}
                              title={failed.map((f) => `${f.devicePreset}: ${f.error ?? 'unknown error'}`).join('\n')}
                            >
                              {failed.length} failed task(s): {failed[0].error?.slice(0, 60) ?? 'unknown'}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td>
                        <StatusPill status={p.status} size="sm" />
                      </td>
                      <td className="mono text-xs">{p.depth}</td>
                      <td className="mono text-xs">{p.discoverySource}</td>
                      <td className="mono text-xs">{p.httpStatus ?? '—'}</td>
                      <td className="mono text-xs">
                        {pageShots.length}
                        <span className="text-muted">/{pageTasks.length}</span>
                      </td>
                      <td className="mono text-xs">{sectionCounts.find((s) => s.pageId === p.id)?.count ?? 0}</td>
                      <td className="mono text-xs">{profiles.find((x) => x.pageId === p.id)?.hasProfile ? 'yes' : 'no'}</td>
                      <td className="mono text-xs">{findingCounts.find((f) => f.pageId === p.id)?.count ?? 0}</td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          <Link
                            href={`/projects/${projectId}/inspect?pageId=${p.id}&scanId=${scanId ?? ''}`}
                            className="btn btn-ghost btn-sm h-6 px-1.5"
                            title="Inspect captures"
                          >
                            <IconImage size={12} />
                          </Link>
                          <Link
                            href={`/projects/${projectId}/audit?pageId=${p.id}&scanId=${scanId ?? ''}`}
                            className="btn btn-ghost btn-sm h-6 px-1.5"
                            title="Audit this page"
                          >
                            <IconSpark size={12} />
                          </Link>
                          <Link href={`/projects/${projectId}/redesign?pageId=${p.id}`} className="btn btn-ghost btn-sm h-6 px-1.5" title="Redesign this page">
                            <IconSliders size={12} />
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 w-6 p-0"
                            title={p.status === 'blocked' ? 'This page was blocked during the scan, so it cannot be re-captured' : 'Re-capture this page'}
                            aria-label={`Re-capture ${p.url}`}
                            disabled={p.status === 'blocked'}
                            onClick={() => {
                              setRecaptureFor(p);
                              setRcDevices(scan?.config.devices?.slice(0, 2) ?? ['desktop-1440']);
                              setRcEngines(scan?.config.engines ?? ['chromium']);
                              setRcTypes(scan?.config.captureTypes ?? ['full-page']);
                            }}
                          >
                            <IconRefresh size={12} />
                          </Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Dialog
        open={Boolean(recaptureFor)}
        onClose={() => setRecaptureFor(null)}
        title="Re-capture page"
        width="max-w-xl"
        description={recaptureFor ? recaptureFor.url : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRecaptureFor(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void recapture()} loading={busy} disabled={busy}>
              <IconRefresh size={14} /> Queue capture tasks
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5">
          <Field label="Device presets" hint={`${rcDevices.length} selected — each adds one task per engine and capture type`}>
            <div className="flex flex-wrap gap-1.5">
              {devices.map((d) => (
                <Chip
                  key={d.id}
                  active={rcDevices.includes(d.id)}
                  title={`${d.width}×${d.height} @${d.deviceScaleFactor}x`}
                  onClick={() => setRcDevices((prev) => (prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]))}
                >
                  {d.name}
                </Chip>
              ))}
            </div>
          </Field>
          <Field label="Engines" hint="Availability is probed on the worker; unavailable engines fail with a recorded error rather than silently skipping.">
            <div className="flex flex-wrap gap-1.5">
              {['chromium', 'firefox', 'webkit'].map((e) => (
                <Chip
                  key={e}
                  active={rcEngines.includes(e)}
                  onClick={() => setRcEngines((prev) => (prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e]))}
                >
                  {e}
                </Chip>
              ))}
            </div>
          </Field>
          <Field label="Capture types">
            <div className="flex flex-wrap gap-1.5">
              {['full-page', 'viewport'].map((c) => (
                <Chip
                  key={c}
                  active={rcTypes.includes(c)}
                  onClick={() => setRcTypes((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]))}
                >
                  {c}
                </Chip>
              ))}
            </div>
          </Field>
          <p className="mono text-[10px] text-muted">
            {rcDevices.length * rcEngines.length * rcTypes.length} task(s) will be queued · scan currently holds {scan?.progress.total ?? 0}
          </p>
          {error ? <ErrorNote>{error}</ErrorNote> : null}
        </div>
      </Dialog>
    </div>
  );
}
