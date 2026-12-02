'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Button,
  Chip,
  EmptyState,
  ErrorNote,
  Field,
  InfoNote,
  Input,
  Panel,
  ProgressBar,
  Select,
  Stat,
  StatusPill,
  Tabs,
  Textarea,
  timeAgo,
  useToast,
} from './ui';
import { IconScan, IconRefresh, IconLayers, IconImage, IconDevice, IconAlert } from './icons';
import type { DevicePreset } from '@/lib/devices';
import type { ScanConfig } from '@/lib/types';

interface ScanSummary {
  id: string;
  sourceUrl: string;
  status: string;
  limitReached: boolean;
  errorSummary: string | null;
  notes: string[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  progress: { discovered: number; queued: number; captured: number; failed: number; skipped: number; blocked: number; total: number };
  config: ScanConfig;
}
interface PageRow {
  id: string;
  url: string;
  status: string;
  depth: number;
  discoverySource: string;
  errorCode: string | null;
  title: string | null;
  httpStatus: number | null;
  finalUrl: string | null;
}
interface TaskRow {
  id: string;
  pageId: string;
  browserEngine: string;
  devicePreset: string;
  captureType: string;
  status: string;
  attempts: number;
  error: string | null;
  completedAt: string | null;
  viewportWidth: number;
  viewportHeight: number;
  deviceScaleFactor: number;
}

const ACTIVE = ['queued', 'discovering', 'capturing', 'analysing'];

/** Rough plain-language finish estimate from the measured capture rate. */
function estimateFinish(scan: { status: string; startedAt: string | null; progress: { captured: number; failed: number; total: number } }): string | null {
  if (scan.status === 'completed' || scan.status === 'failed' || scan.status === 'cancelled') return null;
  const done = scan.progress.captured + scan.progress.failed;
  const total = scan.progress.total;
  if (!scan.startedAt || total <= 0 || done < 1) return null;
  const elapsedMs = Date.now() - new Date(scan.startedAt).getTime();
  if (elapsedMs < 15_000) return null;
  const remaining = total - done;
  if (remaining <= 0) return null;
  const msLeft = (remaining / done) * elapsedMs;
  if (!Number.isFinite(msLeft) || msLeft <= 0) return null;
  const minutes = Math.round(msLeft / 60_000);
  if (minutes < 1) return 'less than a minute left';
  if (minutes < 90) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  return `about ${hours} h ${minutes % 60} min left`;
}

export function ScanClient({
  projectId,
  projectName,
  devices,
  limits,
  scans: initialScans,
  activeScan: initialActive,
  pages: initialPages,
  tasks: initialTasks,
}: {
  projectId: string;
  projectName: string;
  devices: DevicePreset[];
  limits: {
    plan: string;
    planName: string;
    maxPagesPerScan: number;
    maxCapturesPerScan: number;
    maxActiveScansPerUser: number;
    screenshotTtlHours: number;
  };
  scans: ScanSummary[];
  activeScan: ScanSummary | null;
  pages: PageRow[];
  tasks: TaskRow[];
}) {
  const router = useRouter();
  const { push } = useToast();

  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<ScanConfig['mode']>('site');
  // Full scan by default: every device preset, the maximum crawl depth and —
  // when the plan allows it — no page limit at all (maxPages 0 = every page
  // discovery finds). A custom positive value is always respected, within the
  // plan cap when the plan has one.
  const [maxPages, setMaxPages] = useState(limits.maxPagesPerScan > 0 ? limits.maxPagesPerScan : 0);
  const [maxDepth, setMaxDepth] = useState(6);
  const [selected, setSelected] = useState<string[]>(devices.map((d) => d.id));
  const [engines, setEngines] = useState<ScanConfig['engines']>(['chromium']);
  const [captureTypes, setCaptureTypes] = useState<ScanConfig['captureTypes']>(['full-page', 'viewport']);
  const [readiness, setReadiness] = useState<ScanConfig['readiness']>('load');
  const [delayMs, setDelayMs] = useState(600);
  const [exclude, setExclude] = useState('/admin\n/login\n/checkout\n/cart');
  const [includeQuery, setIncludeQuery] = useState(false);
  const [extractSections, setExtractSections] = useState(true);
  const [customUrls, setCustomUrls] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'pages' | 'tasks' | 'log'>('pages');
  const [engineProbe, setEngineProbe] = useState<{ engine: string; available: boolean; detail: string }[] | null>(null);
  const [dispatchConfigured, setDispatchConfigured] = useState(false);

  const [scan, setScan] = useState<ScanSummary | null>(initialActive);
  const [pages, setPages] = useState<PageRow[]>(initialPages);
  const [tasks, setTasks] = useState<TaskRow[]>(initialTasks);
  const [scans, setScans] = useState<ScanSummary[]>(initialScans);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isActive = scan ? ACTIVE.includes(scan.status) : false;

  const poll = useCallback(
    async (scanId: string) => {
      try {
        const res = await fetch(`/api/scans/${scanId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        setScan({
          id: json.scan.id,
          sourceUrl: json.scan.sourceUrl,
          status: json.scan.status,
          limitReached: json.scan.limitReached,
          errorSummary: json.scan.errorSummary,
          notes: json.scan.notes,
          createdAt: json.scan.createdAt,
          startedAt: json.scan.startedAt,
          completedAt: json.scan.completedAt,
          progress: json.scan.progress,
          config: json.scan.config,
        });
        setPages(
          json.pages.map((p: PageRow) => ({
            id: p.id,
            url: p.url,
            status: p.status,
            depth: p.depth,
            discoverySource: p.discoverySource,
            errorCode: p.errorCode,
            title: p.title,
            httpStatus: p.httpStatus,
            finalUrl: p.finalUrl,
          })),
        );
        setTasks(
          json.tasks.map((t: TaskRow) => ({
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
          })),
        );
        if (!ACTIVE.includes(json.scan.status) && pollRef.current) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          const listRes = await fetch(`/api/projects/${projectId}/scans`, { cache: 'no-store' });
          if (listRes.ok) {
            const listJson = await listRes.json();
            setScans(listJson.scans);
          }
          router.refresh();
        }
      } catch {
        /* transient polling failure — next tick retries */
      }
    },
    [projectId, router],
  );

  useEffect(() => {
    if (isActive && scan) {
      pollRef.current = setInterval(() => void poll(scan.id), 2500);
      return () => {
        if (pollRef.current) clearInterval(pollRef.current);
        pollRef.current = null;
      };
    }
  }, [isActive, scan, poll]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/meta?engines=1', { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          if (!cancelled) {
            setEngineProbe(json.engines);
            setDispatchConfigured(Boolean(json?.system?.workerDispatch?.configured));
          }
        }
      } catch {
        /* engine probe is advisory only */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const estimatedTasks = useMemo(() => {
    const pageCount: number | null =
      mode === 'single'
        ? 1
        : maxPages > 0
          ? limits.maxPagesPerScan > 0
            ? Math.min(maxPages, limits.maxPagesPerScan)
            : maxPages
          : limits.maxPagesPerScan > 0
            ? limits.maxPagesPerScan
            : null;
    if (pageCount == null) return null;
    const estimate = pageCount * selected.length * engines.length * captureTypes.length;
    return limits.maxCapturesPerScan > 0 ? Math.min(estimate, limits.maxCapturesPerScan) : estimate;
  }, [mode, maxPages, selected, engines, captureTypes, limits]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!url.trim()) {
      setError('Enter a public URL to scan.');
      return;
    }
    if (!selected.length) {
      setError('Select at least one device preset.');
      return;
    }
    if (!engines.length) {
      setError('Select at least one browser engine.');
      return;
    }
    if (mode === 'selected' && !customUrls.trim()) {
      setError('Selected-page mode needs at least one URL.');
      return;
    }
    setBusy(true);
    try {
      const config: Partial<ScanConfig> = {
        mode,
        maxPages,
        maxDepth,
        devices: selected,
        engines,
        captureTypes,
        readiness,
        delayMs,
        excludePatterns: exclude
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        includeQueryParams: includeQuery,
        extractSections,
        customUrls:
          mode === 'selected'
            ? customUrls
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
      };
      const res = await fetch(`/api/projects/${projectId}/scans`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), config }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Scan request failed (HTTP ${res.status})`);
        if (json?.code === 'backpressure') push('Backpressure: too many active scans', 'error');
        return;
      }
      setScan(json.scan);
      setPages([]);
      setTasks([]);
      push('Scan queued — discovery started', 'ok');
      router.replace(`/projects/${projectId}/scan?scanId=${json.scan.id}`);
      void poll(json.scan.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan request failed.');
    } finally {
      setBusy(false);
    }
  }

  function selectScan(id: string) {
    const found = scans.find((s) => s.id === id) || null;
    setScan(found);
    router.replace(`/projects/${projectId}/scan?scanId=${id}`);
    if (found) void poll(found.id);
  }

  const chromiumAvailable = engineProbe?.find((e) => e.engine === 'chromium')?.available ?? true;

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Scanner</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Scan a website</h1>
          <p className="max-w-2xl text-sm text-2">
            {projectName} · the <span className="mono">{limits.planName}</span> plan is active
            {limits.maxCapturesPerScan > 0
              ? ` (caps: ${limits.maxPagesPerScan} pages, ${limits.maxCapturesPerScan} capture tasks)`
              : ' (scan and capture ceilings are uncapped — your hardware is the limit)'}
            . Discovery runs from sitemaps, robots.txt and internal links; captures run in a real browser, queued as background jobs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {scans.length > 1 ? (
            <>
              <label htmlFor="scan-select" className="sr-only">
                Choose a scan
              </label>
              <Select id="scan-select" className="w-auto" value={scan?.id ?? ''} onChange={(e) => selectScan(e.target.value)}>
                {scans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.status} · {s.sourceUrl.replace(/^https?:\/\//, '').slice(0, 40)} · {timeAgo(s.createdAt)}
                  </option>
                ))}
              </Select>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (scan) void poll(scan.id);
            }}
            disabled={!scan}
            title={!scan ? 'Start a scan first — there is nothing to refresh yet' : 'Refresh scan progress'}
          >
            <IconRefresh size={14} /> Refresh
          </Button>
        </div>
      </header>

      {!chromiumAvailable ? (
        dispatchConfigured ? (
          <InfoNote>
            Browser captures run on the GitHub Actions worker (auto-dispatch: captures execute there and results appear here). This host cannot run a browser by
            design — nothing is missing. Firefox and WebKit additionally need a worker with the Playwright builds — see{' '}
            <span className="mono">BROWSER-ENGINE.md</span>.
          </InfoNote>
        ) : (
          <ErrorNote>
            Chromium could not be launched on this worker: {engineProbe?.find((e) => e.engine === 'chromium')?.detail}. Captures will fail until the browser
            dependencies are installed — see <span className="mono">BROWSER-ENGINE.md</span>. Discovery and analysis of existing data still work.
          </ErrorNote>
        )
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* ------------------------------------------------ configuration */}
        <form onSubmit={start} className="panel flex flex-col gap-3.5 p-4" noValidate>
          <Field
            label="Website URL"
            htmlFor="scan-url"
            required
            hint="Public http(s) only. Private, loopback, link-local, metadata and reserved addresses are blocked."
          >
            <Input id="scan-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" autoComplete="off" />
          </Field>

          <Field label="Scan mode" htmlFor="scan-mode">
            <Select id="scan-mode" value={mode} onChange={(e) => setMode(e.target.value as ScanConfig['mode'])}>
              <option value="site">Entire website (sitemap + internal links)</option>
              <option value="single">Single page only</option>
              <option value="selected">Selected URL list</option>
            </Select>
          </Field>

          {mode === 'selected' ? (
            <Field label="URL list" htmlFor="scan-custom" hint="One URL per line. Each must be same-origin with the URL above.">
              <Textarea
                id="scan-custom"
                rows={4}
                value={customUrls}
                onChange={(e) => setCustomUrls(e.target.value)}
                placeholder={'https://example.com/pricing\nhttps://example.com/about'}
                className="mono"
              />
            </Field>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Max pages"
              htmlFor="scan-pages"
              hint={limits.maxPagesPerScan > 0 ? `plan cap ${limits.maxPagesPerScan}` : maxPages > 0 ? 'custom limit' : 'no cap — every discoverable page'}
            >
              <div className="flex items-center gap-2">
                <Input
                  id="scan-pages"
                  type="number"
                  min={1}
                  {...(limits.maxPagesPerScan > 0 ? { max: limits.maxPagesPerScan } : {})}
                  value={maxPages > 0 ? maxPages : ''}
                  placeholder={limits.maxPagesPerScan > 0 ? String(limits.maxPagesPerScan) : 'No cap'}
                  disabled={maxPages === 0}
                  onChange={(e) => setMaxPages(Math.max(1, Math.floor(Number(e.target.value) || 0)))}
                />
                <label className="flex shrink-0 items-center gap-1.5 text-sm" title="Scan every page discovery finds, with no page limit">
                  <input
                    type="checkbox"
                    checked={maxPages === 0}
                    onChange={(e) => setMaxPages(e.target.checked ? 0 : limits.maxPagesPerScan > 0 ? limits.maxPagesPerScan : 100)}
                  />
                  No cap
                </label>
              </div>
            </Field>
            <Field label="Max depth" htmlFor="scan-depth" hint="0 = seed page only">
              <Input
                id="scan-depth"
                type="number"
                min={0}
                max={6}
                value={maxDepth}
                onChange={(e) => setMaxDepth(Number(e.target.value))}
                disabled={mode === 'single'}
                title={mode === 'single' ? 'Single-page mode captures one URL, so crawl depth does not apply' : undefined}
              />
            </Field>
          </div>

          <Field label="Device presets" hint={`${selected.length} selected · emulated viewports, not physical devices`}>
            <div className="flex flex-col gap-1.5">
              {(['desktop', 'tablet', 'mobile'] as const).map((cat) => (
                <div key={cat} className="flex flex-col gap-1">
                  <span className="label">{cat}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {devices
                      .filter((d) => d.category === cat)
                      .map((d) => (
                        <Chip
                          key={d.id}
                          active={selected.includes(d.id)}
                          title={`${d.width}×${d.height} @${d.deviceScaleFactor}x · ${d.emulationNote}`}
                          onClick={() => setSelected((prev) => (prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]))}
                        >
                          {d.width}×{d.height}
                        </Chip>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </Field>

          <Field label="Browser engines" hint="Availability is probed at runtime on the worker">
            <div className="flex flex-col gap-1.5">
              {(['chromium', 'firefox', 'webkit'] as const).map((eng) => {
                const probe = engineProbe?.find((e) => e.engine === eng);
                const available = probe?.available ?? eng === 'chromium';
                return (
                  <label
                    key={eng}
                    className="flex items-start gap-2 rounded-md border p-2"
                    style={{ borderColor: 'var(--color-border)', opacity: available ? 1 : 0.65 }}
                  >
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={engines.includes(eng)}
                      onChange={() => setEngines((prev) => (prev.includes(eng) ? prev.filter((x) => x !== eng) : ([...prev, eng] as ScanConfig['engines'])))}
                    />
                    <span className="flex flex-col">
                      <span className="text-sm">{eng}</span>
                      <span className="mono text-[10px]" style={{ color: available ? 'var(--color-success)' : 'var(--color-warning)' }}>
                        {probe?.detail || (available ? 'available' : 'unavailable')}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </Field>

          <Field label="Capture types">
            <div className="flex flex-wrap gap-1.5">
              {(['full-page', 'viewport'] as const).map((ct) => (
                <Chip
                  key={ct}
                  active={captureTypes.includes(ct)}
                  onClick={() => setCaptureTypes((prev) => (prev.includes(ct) ? prev.filter((x) => x !== ct) : ([...prev, ct] as ScanConfig['captureTypes'])))}
                >
                  {ct}
                </Chip>
              ))}
              <span className="mono self-center text-[10px] text-muted">section crops are generated automatically when section extraction is on</span>
            </div>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Readiness" htmlFor="scan-readiness" hint="networkidle has a timeout fallback">
              <Select id="scan-readiness" value={readiness} onChange={(e) => setReadiness(e.target.value as ScanConfig['readiness'])}>
                <option value="domcontentloaded">domcontentloaded</option>
                <option value="load">load</option>
                <option value="networkidle">networkidle2 + timeout</option>
              </Select>
            </Field>
            <Field label="Extra delay (ms)" htmlFor="scan-delay" hint="settle time before capture">
              <Input id="scan-delay" type="number" min={0} max={20000} step={100} value={delayMs} onChange={(e) => setDelayMs(Number(e.target.value))} />
            </Field>
          </div>

          <Field label="Exclude patterns" htmlFor="scan-exclude" hint="One per line. Matched against the URL path.">
            <Textarea id="scan-exclude" rows={4} value={exclude} onChange={(e) => setExclude(e.target.value)} className="mono" />
          </Field>

          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={extractSections} onChange={(e) => setExtractSections(e.target.checked)} />
              Extract page sections and design profile
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={includeQuery} onChange={(e) => setIncludeQuery(e.target.checked)} />
              Treat query parameters as distinct URLs
            </label>
          </div>

          {error ? <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote> : null}

          <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: 'var(--color-border)' }}>
            <div className="flex flex-wrap items-center gap-1.5 mono text-[10px] text-muted">
              <IconLayers size={12} />{' '}
              {estimatedTasks == null ? (
                <>
                  every discoverable page × {selected.length} device(s) × {engines.length} engine(s) × {captureTypes.length} capture type(s)
                </>
              ) : (
                <>≈ {estimatedTasks} capture task(s)</>
              )}
              <span className="text-muted">({limits.maxCapturesPerScan > 0 ? `cap ${limits.maxCapturesPerScan}` : 'uncapped'})</span>
            </div>
            <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy}>
              <IconScan size={16} /> Start scan
            </Button>
          </div>
        </form>

        {/* ------------------------------------------------------ results */}
        <div className="flex min-w-0 flex-col gap-4">
          {!scan ? (
            <Panel>
              <EmptyState
                icon={<IconScan size={28} />}
                title="No scan selected"
                body="Configure a scan on the left and start it. Progress, discovered pages and capture tasks appear here while it runs."
              />
            </Panel>
          ) : (
            <>
              <Panel
                title={
                  <span className="flex items-center gap-2">
                    Scan <span className="mono normal-case tracking-normal">{scan.id.slice(0, 8)}</span>
                  </span>
                }
                actions={
                  <>
                    <StatusPill status={scan.status} size="sm" />
                    <Link href={`/projects/${projectId}/inspect?scanId=${scan.id}`} className="btn btn-secondary btn-sm">
                      <IconImage size={13} /> Inspect
                    </Link>
                  </>
                }
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono truncate text-xs">{scan.sourceUrl}</span>
                    {scan.limitReached ? (
                      <span className="chip" style={{ borderColor: 'var(--color-warning)', color: 'var(--color-warning)' }}>
                        <IconAlert size={10} /> partial — limit reached
                      </span>
                    ) : null}
                    <span className="mono ml-auto text-[10px] text-muted">
                      {scan.startedAt ? `started ${timeAgo(scan.startedAt)}` : 'not started'}
                      {scan.completedAt ? ` · completed ${timeAgo(scan.completedAt)}` : ''}
                      {estimateFinish(scan) ? ` · ${estimateFinish(scan)}` : ''}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Stat label="Discovered" value={scan.progress.discovered} hint={`${scan.progress.blocked} blocked`} />
                    <Stat label="Captured" value={scan.progress.captured} tone="ok" hint={`of ${scan.progress.total} tasks`} />
                    <Stat label="Failed" value={scan.progress.failed} tone={scan.progress.failed ? 'bad' : undefined} hint="capture tasks" />
                    <Stat
                      label="Queued"
                      value={scan.progress.queued}
                      tone={scan.progress.queued ? 'warn' : undefined}
                      hint={`${scan.progress.skipped} skipped`}
                    />
                  </div>

                  <ProgressBar
                    value={scan.progress.captured + scan.progress.failed}
                    max={Math.max(1, scan.progress.total)}
                    label={
                      scan.progress.total > 0
                        ? `Capture tasks — ${Math.round(((scan.progress.captured + scan.progress.failed) / Math.max(1, scan.progress.total)) * 100)}% done`
                        : 'Finding pages — captures have not started yet'
                    }
                    tone={scan.status === 'failed' ? 'warning' : 'accent'}
                  />

                  {scan.errorSummary ? <ErrorNote>{scan.errorSummary}</ErrorNote> : null}

                  {scan.status === 'completed' ? (
                    <InfoNote tone="ok">
                      Scan completed. {scan.progress.captured} of {scan.progress.total} capture task(s) succeeded
                      {scan.progress.failed ? `, ${scan.progress.failed} failed` : ''}
                      {scan.progress.blocked ? `, ${scan.progress.blocked} page(s) blocked by policy` : ''}.
                      {scan.limitReached ? ' This was a partial scan — configured limits were reached.' : ''} Captures are temporary for{' '}
                      {limits.screenshotTtlHours}h unless you save them.
                    </InfoNote>
                  ) : null}

                  {scan.notes.length ? (
                    <details className="rounded-md border p-2.5" style={{ borderColor: 'var(--color-border)' }}>
                      <summary className="label cursor-pointer">Scanner notes ({scan.notes.length})</summary>
                      <ul className="mt-2 flex flex-col gap-1">
                        {scan.notes.map((n, i) => (
                          <li key={i} className="mono text-[10px] text-2">
                            › {n}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}

                  <div className="flex flex-wrap gap-1.5">
                    <Chip>mode {scan.config.mode}</Chip>
                    <Chip>{scan.config.maxPages > 0 ? `max ${scan.config.maxPages} pages` : 'no page cap'}</Chip>
                    <Chip>depth {scan.config.maxDepth}</Chip>
                    <Chip>{scan.config.devices.length} device(s)</Chip>
                    <Chip>{scan.config.engines.join(', ')}</Chip>
                    <Chip>{scan.config.captureTypes.join(', ')}</Chip>
                    <Chip>readiness {scan.config.readiness}</Chip>
                    <Chip>+{scan.config.delayMs}ms</Chip>
                    <Chip>sections {scan.config.extractSections ? 'on' : 'off'}</Chip>
                  </div>
                </div>
              </Panel>

              <Tabs<'pages' | 'tasks' | 'log'>
                ariaLabel="Scan detail"
                active={tab}
                onChange={setTab}
                tabs={[
                  { id: 'pages', label: 'Pages', count: pages.length },
                  { id: 'tasks', label: 'Capture tasks', count: tasks.length },
                  { id: 'log', label: 'History', count: scans.length },
                ]}
              />

              <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
                {tab === 'pages' ? (
                  pages.length === 0 ? (
                    <Panel>
                      <EmptyState
                        icon={<IconLayers size={24} />}
                        title={isActive ? 'Discovering pages…' : 'No pages discovered'}
                        body={
                          isActive
                            ? 'Sitemaps, robots.txt and internal links are being crawled within the configured limits.'
                            : 'Discovery produced no pages inside the configured limits, or all were excluded.'
                        }
                      />
                    </Panel>
                  ) : (
                    <Panel dense>
                      <div className="max-h-[52vh] overflow-auto">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>URL</th>
                              <th>Status</th>
                              <th>Depth</th>
                              <th>Source</th>
                              <th>HTTP</th>
                              <th>Error</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pages.map((p) => (
                              <tr key={p.id}>
                                <td className="max-w-[40ch]">
                                  <Link
                                    href={`/projects/${projectId}/inspect?pageId=${p.id}&scanId=${scan.id}`}
                                    className="mono truncate text-xs hover:underline"
                                    title={p.title || p.url}
                                  >
                                    {p.url}
                                  </Link>
                                </td>
                                <td>
                                  <StatusPill status={p.status} size="sm" />
                                </td>
                                <td className="mono text-xs">{p.depth}</td>
                                <td className="mono text-xs">{p.discoverySource}</td>
                                <td className="mono text-xs">{p.httpStatus ?? '—'}</td>
                                <td className="mono text-xs" style={{ color: p.errorCode ? 'var(--color-error)' : undefined }}>
                                  {p.errorCode ?? '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Panel>
                  )
                ) : null}

                {tab === 'tasks' ? (
                  tasks.length === 0 ? (
                    <Panel>
                      <EmptyState
                        icon={<IconDevice size={24} />}
                        title={isActive ? 'Expanding capture tasks…' : 'No capture tasks'}
                        body="One task per page × device preset × engine × capture type, each with an idempotency key."
                      />
                    </Panel>
                  ) : (
                    <Panel dense>
                      <div className="max-h-[52vh] overflow-auto">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Device</th>
                              <th>Engine</th>
                              <th>Type</th>
                              <th>Status</th>
                              <th>Attempts</th>
                              <th>Error</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tasks.map((t) => (
                              <tr key={t.id}>
                                <td className="mono text-xs">
                                  {t.devicePreset}
                                  <span className="text-muted">
                                    {' '}
                                    {t.viewportWidth}×{t.viewportHeight}@{t.deviceScaleFactor}x
                                  </span>
                                </td>
                                <td className="mono text-xs">{t.browserEngine}</td>
                                <td className="mono text-xs">{t.captureType}</td>
                                <td>
                                  <StatusPill status={t.status} size="sm" />
                                </td>
                                <td className="mono text-xs">{t.attempts}</td>
                                <td
                                  className="mono max-w-[36ch] truncate text-xs"
                                  style={{ color: t.error ? 'var(--color-error)' : undefined }}
                                  title={t.error || undefined}
                                >
                                  {t.error ?? '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Panel>
                  )
                ) : null}

                {tab === 'log' ? (
                  <Panel dense>
                    <div className="overflow-auto">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>URL</th>
                            <th>Status</th>
                            <th>Captures</th>
                            <th>Failed</th>
                            <th>Partial</th>
                            <th>Started</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {scans.map((s) => (
                            <tr key={s.id}>
                              <td className="mono max-w-[36ch] truncate text-xs">{s.sourceUrl}</td>
                              <td>
                                <StatusPill status={s.status} size="sm" />
                              </td>
                              <td className="mono text-xs">
                                {s.progress.captured}/{s.progress.total}
                              </td>
                              <td className="mono text-xs" style={{ color: s.progress.failed ? 'var(--color-error)' : undefined }}>
                                {s.progress.failed}
                              </td>
                              <td className="mono text-xs">{s.limitReached ? 'yes' : 'no'}</td>
                              <td className="mono text-xs">{timeAgo(s.startedAt || s.createdAt)}</td>
                              <td>
                                <Button size="sm" variant="ghost" onClick={() => selectScan(s.id)}>
                                  Open
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Panel>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
