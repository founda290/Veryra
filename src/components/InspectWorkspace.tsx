'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Button,
  Chip,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  InfoNote,
  Input,
  Panel,
  Select,
  Stat,
  StatusPill,
  Tabs,
  formatBytes,
  timeAgo,
  useToast,
} from './ui';
import { ScreenshotViewer, type DetectedSection, type RegionSelection } from './ScreenshotViewer';
import { CompareSlider } from './CompareSlider';
import { RecommendationCard } from './RecommendationCard';
import { AiChat } from './AiChat';
import {
  IconScan,
  IconImage,
  IconLayers,
  IconSearch,
  IconDownload,
  IconSave,
  IconCompare,
  IconSpark,
  IconAlert,
  IconList,
  IconGrid,
  IconSliders,
  IconDevice,
  IconChat,
  IconCopy,
} from './icons';
import type { DevicePreset } from '@/lib/devices';
import { SUPPORTED_FORMATS } from '@/lib/types';
import type { Audit, DesignProfile, DesignVariation, DiscoveredPage, PageSection, Recommendation, SavedAsset, Scan, Screenshot } from '@/lib/types';

const imageUrl = (id: string) => `/api/screenshots/${id}/image`;

interface Comparison {
  diffPercentage: number;
  changedPixels: number | null;
  totalPixels: number | null;
  identical: boolean | null;
  dimensionMismatch: unknown;
  maskedRegions: unknown;
  toleranceApplied: boolean;
  artifacts: Record<string, string>;
  bands: { index: number; y: number; height: number; diffPercentage: number }[] | null;
  conditions: { matched: boolean; a: Record<string, unknown>; b: Record<string, unknown> };
}

type Tab = 'findings' | 'profile' | 'sections' | 'audits' | 'saved' | 'assistant';

export function InspectWorkspace({
  projectId,
  projectName,
  devices,
  ttlHours,
  scans,
  activeScanId,
  pages,
  selectedPageId,
  screenshots,
  sections,
  profile,
  recommendations,
  audits,
  variations,
  assets,
  initialScreenshotId,
  initialDevice,
}: {
  projectId: string;
  projectName: string;
  devices: DevicePreset[];
  ttlHours: number;
  scans: Scan[];
  activeScanId: string | null;
  pages: DiscoveredPage[];
  selectedPageId: string | null;
  screenshots: Screenshot[];
  sections: PageSection[];
  profile: DesignProfile | null;
  recommendations: Recommendation[];
  audits: Audit[];
  variations: DesignVariation[];
  assets: SavedAsset[];
  initialScreenshotId: string | null;
  initialDevice: string | null;
}) {
  const router = useRouter();
  const { push } = useToast();

  const [scanId, setScanId] = useState(activeScanId);
  const [pageId, setPageId] = useState<string | null>(selectedPageId);
  const [device, setDevice] = useState<string | null>(initialDevice);
  const [kinds, setKinds] = useState<string[]>(['capture', 'preview', 'section', 'heatmap', 'overlay', 'side-by-side']);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(initialScreenshotId);
  const [overlays, setOverlays] = useState(true);
  const [isolate, setIsolate] = useState(false);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('findings');
  const [region, setRegion] = useState<RegionSelection | null>(null);
  const [gridMode, setGridMode] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<null | 'region' | 'convert' | 'save' | 'compare'>(null);
  const [compareWith, setCompareWith] = useState<string | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [assetName, setAssetName] = useState('');
  const [convertFormat, setConvertFormat] = useState<string>('webp');
  const [error, setError] = useState<string | null>(null);

  // Keep selections in the URL so evidence is shareable.
  useEffect(() => {
    const params = new URLSearchParams();
    if (scanId) params.set('scanId', scanId);
    if (pageId) params.set('pageId', pageId);
    if (activeId) params.set('screenshotId', activeId);
    if (device) params.set('device', device);
    router.replace(`/projects/${projectId}/inspect?${params.toString()}`, { scroll: false });
  }, [router, projectId, scanId, pageId, activeId, device]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return screenshots.filter(
      (s) =>
        kinds.includes(s.kind) &&
        (!pageId || s.pageId === pageId) &&
        (!device || s.devicePreset === device) &&
        (!q || `${s.name || ''} ${s.devicePreset} ${s.pageUrl} ${s.captureType} ${s.browserEngine} ${s.kind}`.toLowerCase().includes(q)),
    );
  }, [screenshots, kinds, pageId, device, query]);

  const active = useMemo(() => screenshots.find((s) => s.id === activeId) ?? filtered[0] ?? null, [screenshots, activeId, filtered]);

  const viewerSections: DetectedSection[] = useMemo(() => {
    if (!active) return [];
    return sections
      .filter((s) => s.pageId === active.pageId)
      .map((s) => ({
        id: s.id,
        sectionType: s.sectionType,
        selectorReference: s.selectorReference,
        boundingBox: s.boundingBox,
        confidence: s.confidence,
      }));
  }, [sections, active]);

  const findingsForActive = useMemo(() => {
    if (!active) return [];
    return recommendations.filter((r) => r.pageId === active.pageId);
  }, [recommendations, active]);

  const compareCandidates = useMemo(() => {
    if (!active) return [];
    return screenshots.filter(
      (s) =>
        s.id !== active.id &&
        s.pageId === active.pageId &&
        s.kind === 'capture' &&
        (s.devicePreset !== active.devicePreset || s.browserEngine !== active.browserEngine || s.captureType !== active.captureType),
    );
  }, [screenshots, active]);

  const compareShot = comparison && compareWith ? (screenshots.find((s) => s.id === compareWith) ?? null) : null;
  const expired = active ? Boolean(active.expiresAt && active.expiresAt < new Date().toISOString() && !active.saved) : false;
  const selectedPage = pages.find((p) => p.id === pageId) ?? null;

  const runCompare = useCallback(async () => {
    if (!active) {
      setError('Select a capture to compare.');
      return;
    }
    if (!compareWith) {
      setError('Choose the capture to compare against in the compare picker first.');
      return;
    }
    setBusy('compare');
    setError(null);
    try {
      const res = await fetch('/api/compare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ aId: active.id, bId: compareWith, bands: true }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Comparison failed (HTTP ${res.status})`);
      setComparison(json as Comparison);
      push(`Pixel diff complete — ${(json as Comparison).diffPercentage}% of pixels differ`, 'ok');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Comparison failed.');
    } finally {
      setBusy(null);
    }
  }, [active, compareWith, push]);

  async function cropRegion() {
    if (!active || !region) return;
    setBusy('region');
    setError(null);
    try {
      const res = await fetch(`/api/screenshots/${active.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'region', region }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      push(`Region crop queued (job ${String(json.jobId).slice(0, 8)}) — it appears in the gallery when done`, 'ok');
      setRegion(null);
      window.setTimeout(() => router.refresh(), 5000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Region extraction failed.');
    } finally {
      setBusy(null);
    }
  }

  async function convertActive() {
    if (!active) return;
    setBusy('convert');
    setError(null);
    try {
      const res = await fetch(`/api/screenshots/${active.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'convert', format: convertFormat }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      push(`Converted to ${convertFormat} (${formatBytes(json.bytes)})`, 'ok');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Conversion failed.');
    } finally {
      setBusy(null);
    }
  }

  async function toggleSaved() {
    if (!active) return;
    try {
      const res = await fetch(`/api/screenshots/${active.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ saved: !active.saved }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      push(active.saved ? `Unsaved — the ${ttlHours}h TTL is restored` : 'Marked as saved', 'ok');
      setReloadKey((k) => k + 1);
      router.refresh();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Update failed', 'error');
    }
  }

  async function saveAsset() {
    if (!active) return;
    setBusy('save');
    try {
      const res = await fetch(`/api/projects/${projectId}/assets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ screenshotId: active.id, name: assetName.trim() || undefined }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const bytes = (json.asset.metadata as { bytes?: number }).bytes;
      push(`Saved permanently (${formatBytes(bytes)})`, 'ok');
      setSaveOpen(false);
      router.refresh();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Save failed', 'error');
    } finally {
      setBusy(null);
    }
  }

  if (!scans.length) {
    return (
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
        <Panel>
          <EmptyState
            icon={<IconScan size={28} />}
            title="Nothing to inspect yet"
            body="Inspect works on captures produced by a scan. Run one first — discovery, capture and section extraction happen in background jobs."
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
          <span className="label">Inspect</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Visual evidence</h1>
          <p className="max-w-2xl text-sm text-2">
            {projectName} · zoom into real captures, overlay detected sections, crop manual regions and compare across devices or engines.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor="inspect-scan" className="sr-only">
            Scan
          </label>
          <Select
            id="inspect-scan"
            className="w-auto max-w-[300px]"
            value={scanId ?? ''}
            onChange={(e) => {
              setScanId(e.target.value);
              setPageId(null);
              setActiveId(null);
              setComparison(null);
            }}
          >
            {scans.map((s) => (
              <option key={s.id} value={s.id}>
                {s.status} · {s.sourceUrl.replace(/^https?:\/\//, '').slice(0, 32)} · {s.progress.captured} captures · {timeAgo(s.createdAt)}
              </option>
            ))}
          </Select>
          <Link href={`/projects/${projectId}/redesign`} className="btn btn-secondary btn-sm">
            <IconSliders size={13} /> Redesign
          </Link>
          <Link href={`/projects/${projectId}/exports`} className="btn btn-ghost btn-sm">
            Export
          </Link>
        </div>
      </header>

      {error ? <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote> : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Pages" value={pages.length} hint={`${pages.filter((p) => p.status === 'captured').length} captured`} />
        <Stat label="Captures" value={screenshots.filter((s) => s.kind === 'capture').length} tone="ok" hint={`${screenshots.length} images total`} />
        <Stat label="Sections" value={sections.length} hint={profile ? 'profile measured' : 'no profile yet'} />
        <Stat
          label="Findings"
          value={recommendations.length}
          tone={recommendations.some((r) => r.priority === 'critical') ? 'bad' : undefined}
          hint={`${recommendations.filter((r) => r.status === 'open').length} open`}
        />
        <Stat label="Saved assets" value={assets.length} hint={`${screenshots.filter((s) => s.temporary && !s.saved).length} temporary`} />
        <Stat label="Variations" value={variations.length} hint={`${variations.filter((v) => v.status === 'rendered').length} rendered`} />
      </div>

      {/* ---------------------------------------------------------- filters */}
      <Panel dense>
        <div className="flex flex-col gap-2.5 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1">
              <IconSearch size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <label htmlFor="inspect-search" className="sr-only">
                Search screenshots
              </label>
              <Input
                id="inspect-search"
                className="pl-8"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by device, page URL, name, kind or engine"
              />
            </div>
            <label htmlFor="inspect-page" className="sr-only">
              Page
            </label>
            <Select
              id="inspect-page"
              className="w-auto max-w-[240px]"
              value={pageId ?? ''}
              onChange={(e) => {
                setPageId(e.target.value || null);
                setActiveId(null);
                setSelectedSectionId(null);
                setComparison(null);
              }}
            >
              <option value="">All pages ({pages.length})</option>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title || p.url.replace(/^https?:\/\//, '').slice(0, 40)}
                </option>
              ))}
            </Select>
            <label htmlFor="inspect-device" className="sr-only">
              Device preset
            </label>
            <Select
              id="inspect-device"
              className="w-auto"
              value={device ?? ''}
              onChange={(e) => {
                setDevice(e.target.value || null);
                setActiveId(null);
              }}
            >
              <option value="">All devices</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.width}×{d.height} @{d.deviceScaleFactor}x
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setGridMode((g) => !g)}
              aria-pressed={gridMode}
              title={gridMode ? 'Switch to the single-image viewer' : 'Switch to the thumbnail grid'}
            >
              {gridMode ? <IconList size={14} /> : <IconGrid size={14} />} {gridMode ? 'Viewer' : 'Grid'}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="label mr-1">Kinds</span>
            {['capture', 'preview', 'section', 'heatmap', 'overlay', 'side-by-side'].map((k) => (
              <Chip key={k} active={kinds.includes(k)} onClick={() => setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))}>
                {k}
              </Chip>
            ))}
            <span className="mono ml-auto text-[10px] text-muted">
              {filtered.length} of {screenshots.length}
            </span>
          </div>
        </div>
      </Panel>

      {selectedPage && selectedPage.status !== 'captured' ? (
        <InfoNote tone="warn">
          This page is <strong>{selectedPage.status}</strong>
          {selectedPage.errorCode ? ` (${selectedPage.errorCode})` : ''}
          {selectedPage.httpStatus ? ` with HTTP ${selectedPage.httpStatus}` : ''}. There is no capture for it, so no visual evidence exists — nothing has been
          invented to fill the gap.
        </InfoNote>
      ) : null}

      {/* ------------------------------------------------------- main split */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,370px)]">
        <div className="flex min-w-0 flex-col gap-3">
          {!active ? (
            <Panel>
              <EmptyState
                icon={<IconImage size={26} />}
                title="No screenshot matches those filters"
                body="Change the page, device or kind filters, or run a scan that captures this page."
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setPageId(null);
                      setDevice(null);
                      setQuery('');
                      setKinds(['capture', 'preview', 'section', 'heatmap', 'overlay', 'side-by-side']);
                    }}
                  >
                    Reset filters
                  </Button>
                }
              />
            </Panel>
          ) : gridMode ? (
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {filtered.map((s) => (
                <li key={s.id} className="panel overflow-hidden">
                  <button
                    type="button"
                    className="block w-full text-left"
                    onClick={() => {
                      setActiveId(s.id);
                      setGridMode(false);
                    }}
                    aria-current={s.id === active.id}
                    title={`${s.kind} · ${s.devicePreset} · ${s.width}×${s.height}`}
                  >
                    <img
                      src={imageUrl(s.id)}
                      alt={`${s.kind} capture of ${s.pageUrl} at ${s.devicePreset}`}
                      loading="lazy"
                      className="block aspect-video w-full object-cover object-top"
                      style={{ background: 'var(--color-bg)' }}
                    />
                    <span className="flex flex-col gap-0.5 px-2 py-1.5">
                      <span className="mono truncate text-[10px]">{s.name || `${s.devicePreset} · ${s.captureType}`}</span>
                      <span className="mono truncate text-[10px] text-muted">
                        {s.kind} · {s.width}×{s.height} · {s.saved ? 'saved' : 'temp'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <Chip active>{active.kind}</Chip>
                <Chip>{active.devicePreset}</Chip>
                <Chip>{active.browserEngine}</Chip>
                <Chip>{active.captureType}</Chip>
                <Chip>
                  {active.width}×{active.height}
                </Chip>
                {active.partial ? (
                  <Chip active>
                    <IconAlert size={10} /> partial capture
                  </Chip>
                ) : null}
                {active.saved ? (
                  <Chip active>saved permanently</Chip>
                ) : (
                  <Chip>temporary · expires {active.expiresAt ? timeAgo(active.expiresAt) : 'no TTL'}</Chip>
                )}
                <span className="mono ml-auto text-[10px] text-muted">{active.title || active.pageUrl}</span>
              </div>

              {expired ? (
                <InfoNote tone="warn">
                  This capture’s TTL has passed, so its object may already be purged. The record is kept for auditability; re-run the scan to produce fresh
                  evidence.
                </InfoNote>
              ) : null}
              {active.partial ? (
                <InfoNote tone="warn">
                  <strong>Partial capture.</strong> The renderer stopped at {active.height}px instead of the requested document height
                  {typeof (active.metadata as { requestedHeight?: number }).requestedHeight === 'number'
                    ? ` (${(active.metadata as { requestedHeight: number }).requestedHeight}px)`
                    : ''}
                  . Very long or infinitely scrolling pages can do this. The missing area was never rendered and is not shown.
                </InfoNote>
              ) : null}

              <div className="panel flex flex-col gap-2 p-2.5">
                <ScreenshotViewer
                  key={active.id}
                  src={imageUrl(active.id)}
                  alt={`${active.kind} capture of ${active.pageUrl} at ${active.devicePreset} (${active.width}×${active.height})`}
                  sections={overlays ? viewerSections : []}
                  selectedSectionId={selectedSectionId}
                  onSelectSection={setSelectedSectionId}
                  onRegionSelected={setRegion}
                  width={active.width}
                  height={active.height}
                  deviceScaleFactor={active.deviceScaleFactor}
                  isolateSection={isolate}
                  reloadKey={reloadKey}
                />

                <div className="flex flex-wrap items-center gap-1.5 border-t pt-2" style={{ borderColor: 'var(--color-border)' }}>
                  <Chip active={overlays} onClick={() => setOverlays((o) => !o)} title="Overlay detected sections (heuristic, with confidence)">
                    <IconLayers size={11} /> {overlays ? 'overlays on' : 'overlays off'}
                  </Chip>
                  <Chip active={isolate} onClick={() => setIsolate((i) => !i)} title="Show only the selected section overlay">
                    {isolate ? 'isolate selected' : 'show all sections'}
                  </Chip>
                  <span className="mono text-[10px] text-muted">{viewerSections.length} section(s) detected on this page</span>
                  <span className="mono ml-auto text-[10px] text-muted">
                    viewport {active.viewportWidth}×{active.viewportHeight} · scale {active.deviceScaleFactor}x · captured {timeAgo(active.createdAt)}
                  </span>
                </div>

                {region ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                    <span className="mono text-[10px]">
                      region {Math.round(region.x)},{Math.round(region.y)} {Math.round(region.width)}×{Math.round(region.height)} CSS px
                    </span>
                    <Button variant="primary" size="sm" onClick={() => void cropRegion()} loading={busy === 'region'} disabled={busy !== null}>
                      <IconCopy size={13} /> Crop region
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setRegion(null)} disabled={busy !== null}>
                      Clear
                    </Button>
                    <span className="mono text-[10px] text-muted">Runs as a background job; the crop joins this gallery when done.</span>
                  </div>
                ) : null}
              </div>

              {/* -------------------------------------------------- actions */}
              <Panel title="Capture actions" dense>
                <div className="flex flex-col gap-2.5 p-2.5">
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Convert to" htmlFor="convert-format" hint="Re-encodes with sharp; no quality claim is made about lossy formats.">
                      <Select id="convert-format" className="w-auto" value={convertFormat} onChange={(e) => setConvertFormat(e.target.value)}>
                        {SUPPORTED_FORMATS.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Button variant="secondary" size="sm" onClick={() => void convertActive()} loading={busy === 'convert'} disabled={busy !== null}>
                      <IconImage size={13} /> Convert
                    </Button>
                    <a className="btn btn-secondary btn-sm" href={`/api/screenshots/${active.id}/download?format=${convertFormat}`}>
                      <IconDownload size={13} /> Download {convertFormat}
                    </a>
                    <a className="btn btn-ghost btn-sm" href={`/api/screenshots/${active.id}/download`}>
                      <IconDownload size={13} /> Original
                    </a>
                    <Button
                      variant="secondary"
                      size="sm"
                      title={active.saved ? 'Already in saved assets — use Unsave to restore the TTL' : 'Save this capture as a named asset'}
                      disabled={active.saved}
                      onClick={() => {
                        setAssetName(active.name || `${active.devicePreset}-${active.captureType}`);
                        setSaveOpen(true);
                      }}
                    >
                      <IconSave size={13} /> {active.saved ? 'Saved' : 'Save asset'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void toggleSaved()}>
                      {active.saved ? 'Unsave (restore TTL)' : 'Mark saved'}
                    </Button>
                    <Link href={`/projects/${projectId}/redesign?pageId=${active.pageId}&screenshotId=${active.id}`} className="btn btn-ghost btn-sm">
                      <IconSliders size={13} /> Redesign this page
                    </Link>
                  </div>
                  <details className="rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                    <summary className="label cursor-pointer">Capture record</summary>
                    <pre className="mt-1.5 max-h-52 overflow-auto text-[10px]">
                      {JSON.stringify(
                        {
                          id: active.id,
                          kind: active.kind,
                          devicePreset: active.devicePreset,
                          browserEngine: active.browserEngine,
                          captureType: active.captureType,
                          dimensions: `${active.width}×${active.height}`,
                          viewport: `${active.viewportWidth}×${active.viewportHeight}`,
                          deviceScaleFactor: active.deviceScaleFactor,
                          pageUrl: active.pageUrl,
                          title: active.title,
                          partial: active.partial,
                          saved: active.saved,
                          temporary: active.temporary,
                          expiresAt: active.expiresAt,
                          createdAt: active.createdAt,
                          parentScreenshotId: active.parentScreenshotId,
                          storageKey: active.storageKey,
                          metadata: active.metadata,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                </div>
              </Panel>

              {/* -------------------------------------------------- compare */}
              <Panel
                title={
                  <span className="flex items-center gap-1.5">
                    <IconCompare size={14} /> Compare
                  </span>
                }
                actions={
                  comparison ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setComparison(null);
                        setCompareWith(null);
                      }}
                    >
                      Clear
                    </Button>
                  ) : null
                }
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex min-w-[240px] flex-1 flex-col gap-1.5">
                      <label htmlFor="compare-with" className="label">
                        Compare against
                      </label>
                      <Select
                        id="compare-with"
                        value={compareWith ?? ''}
                        onChange={(e) => {
                          setCompareWith(e.target.value || null);
                          setComparison(null);
                        }}
                      >
                        <option value="">Choose another capture of this page…</option>
                        {compareCandidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.devicePreset} · {c.browserEngine} · {c.captureType} · {c.width}×{c.height}
                          </option>
                        ))}
                      </Select>
                      <span className="text-xs text-muted">Another capture of the same page — a different device preset, engine or capture type.</span>
                    </div>
                    <Button variant="primary" size="sm" onClick={() => void runCompare()} disabled={busy !== null} loading={busy === 'compare'}>
                      <IconCompare size={14} /> Run pixel diff
                    </Button>
                  </div>

                  {compareCandidates.length === 0 ? (
                    <p className="text-xs text-muted">
                      No other capture of this page exists yet, so there is nothing to compare. Scan additional device presets or engines to enable cross-device
                      comparison — Veyra will not synthesise a second view.
                    </p>
                  ) : null}

                  {comparison && compareShot ? (
                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <Stat
                          label="Pixels differing"
                          value={`${comparison.diffPercentage}%`}
                          tone={comparison.diffPercentage > 25 ? 'warn' : 'ok'}
                          hint={
                            comparison.identical
                              ? 'visually identical within tolerance'
                              : `${comparison.changedPixels ?? '?'} of ${comparison.totalPixels ?? '?'} px`
                          }
                        />
                        <Stat
                          label="Changed bands"
                          value={comparison.bands ? `${comparison.bands.filter((b) => b.diffPercentage > 1).length}/${comparison.bands.length}` : '—'}
                          hint="80px vertical bands"
                        />
                        <Stat
                          label="Baseline"
                          value={`${active.viewportWidth}×${active.viewportHeight}`}
                          hint={`${active.devicePreset} · ${active.browserEngine}`}
                        />
                        <Stat
                          label="Target"
                          value={`${compareShot.viewportWidth}×${compareShot.viewportHeight}`}
                          hint={`${compareShot.devicePreset} · ${compareShot.browserEngine}`}
                        />
                      </div>

                      {!comparison.conditions.matched ? (
                        <InfoNote tone="warn">
                          These captures use different conditions, so the diff includes viewport, engine and scale differences — not only design differences.
                          For a like-for-like comparison, pick the same device preset and engine.
                        </InfoNote>
                      ) : null}
                      {comparison.dimensionMismatch ? (
                        <InfoNote>
                          Dimensions were normalised before comparison: <span className="mono">{JSON.stringify(comparison.dimensionMismatch)}</span>.
                          {comparison.toleranceApplied ? ' A small per-channel tolerance was applied so anti-aliasing noise is not reported as a change.' : ''}
                        </InfoNote>
                      ) : null}

                      <CompareSlider
                        beforeSrc={imageUrl(active.id)}
                        afterSrc={imageUrl(compareShot.id)}
                        beforeLabel={`${active.devicePreset} · ${active.captureType}`}
                        afterLabel={`${compareShot.devicePreset} · ${compareShot.captureType}`}
                        aspectHint={`${active.width}×${active.height} vs ${compareShot.width}×${compareShot.height}`}
                      />

                      <div className="flex flex-wrap gap-1.5">
                        {comparison.artifacts['heatmap'] ? (
                          <a className="btn btn-secondary btn-sm" href={imageUrl(comparison.artifacts['heatmap'])} target="_blank" rel="noreferrer">
                            <IconLayers size={13} /> Heatmap
                          </a>
                        ) : null}
                        {comparison.artifacts['overlay'] ? (
                          <a className="btn btn-secondary btn-sm" href={imageUrl(comparison.artifacts['overlay'])} target="_blank" rel="noreferrer">
                            <IconImage size={13} /> Overlay
                          </a>
                        ) : null}
                        {comparison.artifacts['side-by-side'] ? (
                          <a className="btn btn-secondary btn-sm" href={imageUrl(comparison.artifacts['side-by-side'])} target="_blank" rel="noreferrer">
                            <IconCompare size={13} /> Side by side
                          </a>
                        ) : null}
                        {comparison.artifacts['heatmap'] ? (
                          <a className="btn btn-ghost btn-sm" href={`/api/screenshots/${comparison.artifacts['heatmap']}/download`}>
                            <IconDownload size={13} /> Download heatmap
                          </a>
                        ) : null}
                      </div>

                      {comparison.bands && comparison.bands.length ? (
                        <details className="rounded-md border p-2.5" style={{ borderColor: 'var(--color-border)' }}>
                          <summary className="label cursor-pointer">
                            Vertical band analysis ({comparison.bands.filter((b) => b.diffPercentage > 1).length} of {comparison.bands.length} bands changed)
                          </summary>
                          <ul className="mt-2 flex flex-col gap-1">
                            {comparison.bands.slice(0, 24).map((b) => (
                              <li key={b.index} className="mono flex items-center gap-2 text-[10px]">
                                <span className="w-16 shrink-0">band {b.index}</span>
                                <span className="w-24 shrink-0 text-muted">
                                  y {b.y}+{b.height}
                                </span>
                                <span className="h-1 flex-1 rounded-full" style={{ background: 'var(--color-surface-2)' }}>
                                  <span
                                    className="block h-1 rounded-full"
                                    style={{
                                      width: `${Math.min(100, b.diffPercentage)}%`,
                                      background:
                                        b.diffPercentage > 20 ? 'var(--color-error)' : b.diffPercentage > 1 ? 'var(--color-warning)' : 'var(--color-success)',
                                    }}
                                  />
                                </span>
                                <span className="w-12 shrink-0 text-right">{b.diffPercentage}%</span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </Panel>

              {/* ------------------------------------------------ filmstrip */}
              {filtered.length > 1 ? (
                <Panel title={`Captures (${filtered.length})`} dense>
                  <div className="no-scrollbar flex gap-2 overflow-x-auto p-2.5">
                    {filtered.slice(0, 24).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setActiveId(s.id);
                          setSelectedSectionId(null);
                        }}
                        aria-current={s.id === active.id}
                        className="flex w-32 shrink-0 flex-col gap-1 rounded-md border p-1 text-left transition-colors"
                        style={{ borderColor: s.id === active.id ? 'var(--color-accent)' : 'var(--color-border)' }}
                        title={`${s.kind} · ${s.devicePreset} · ${s.captureType}`}
                      >
                        <img
                          src={imageUrl(s.id)}
                          alt=""
                          loading="lazy"
                          className="block h-16 w-full rounded object-cover object-top"
                          style={{ background: 'var(--color-bg)' }}
                        />
                        <span className="mono truncate text-[9px]">{s.devicePreset}</span>
                        <span className="mono truncate text-[9px] text-muted">
                          {s.captureType} · {s.kind}
                        </span>
                      </button>
                    ))}
                  </div>
                </Panel>
              ) : null}
            </>
          )}
        </div>

        {/* ------------------------------------------------------ side panel */}
        <aside className="flex min-w-0 flex-col gap-3">
          <Tabs<Tab>
            ariaLabel="Inspect panels"
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'findings', label: 'Findings', count: findingsForActive.length },
              { id: 'sections', label: 'Sections', count: sections.length },
              { id: 'profile', label: 'Profile' },
              { id: 'audits', label: 'Audits', count: audits.length },
              { id: 'saved', label: 'Saved', count: assets.length },
              { id: 'assistant', label: 'AI' },
            ]}
          />

          <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex min-w-0 flex-col gap-3">
            {tab === 'findings' ? (
              findingsForActive.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<IconSpark size={24} />}
                    title="No findings for this page"
                    body="Findings come from an audit of the measured design profile. Run one to see evidence, priorities and implementation hints."
                    action={
                      <Link href={`/projects/${projectId}/audit?pageId=${active?.pageId ?? ''}`} className="btn btn-primary btn-sm">
                        <IconSpark size={13} /> Run audit
                      </Link>
                    }
                  />
                </Panel>
              ) : (
                <ul className="flex flex-col gap-2">
                  {findingsForActive.map((r) => (
                    <li key={r.id}>
                      <RecommendationCard rec={r} projectId={projectId} compact onChange={() => router.refresh()} />
                    </li>
                  ))}
                </ul>
              )
            ) : null}

            {tab === 'sections' ? (
              sections.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<IconGrid size={24} />}
                    title="No sections detected"
                    body="Section extraction runs during capture when enabled. Detection is heuristic, so every section carries a confidence value rather than being presented as exact."
                  />
                </Panel>
              ) : (
                <ul className="flex flex-col gap-2">
                  {sections.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="panel w-full p-2.5 text-left transition-colors hover:border-veyra-border-strong"
                        aria-pressed={selectedSectionId === s.id}
                        onClick={() => {
                          setSelectedSectionId(selectedSectionId === s.id ? null : s.id);
                          setOverlays(true);
                        }}
                      >
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="mono text-xs">{s.sectionType}</span>
                          <span
                            className="mono ml-auto text-[10px]"
                            style={{
                              color: s.confidence >= 0.8 ? 'var(--color-success)' : s.confidence >= 0.5 ? 'var(--color-warning)' : 'var(--color-error)',
                            }}
                          >
                            {Math.round(s.confidence * 100)}% confidence
                          </span>
                        </span>
                        <span className="mono mt-1 block truncate text-[10px] text-muted">{s.selectorReference}</span>
                        <span className="mono mt-0.5 block text-[10px] text-muted">
                          box {s.boundingBox.x},{s.boundingBox.y} {s.boundingBox.width}×{s.boundingBox.height} CSS px
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}

            {tab === 'profile' ? (
              !profile ? (
                <Panel>
                  <EmptyState
                    icon={<IconLayers size={24} />}
                    title="No design profile"
                    body="Profiles are measured from captured DOM and computed styles during section extraction. Re-run the scan with section extraction enabled."
                  />
                </Panel>
              ) : (
                <div className="flex flex-col gap-2.5">
                  <Panel title="Colours">
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {(['primary', 'accent', 'background', 'text'] as const).map((role) => (
                          <span key={role} className="chip" title={`${role}: ${profile.colors[role] ?? 'not detected'}`}>
                            <span
                              aria-hidden
                              className="mr-1 inline-block h-2.5 w-2.5 rounded-sm"
                              style={{ background: profile.colors[role] || 'transparent', border: '1px solid var(--color-border-strong)' }}
                            />
                            <span className="mono">{role}</span>
                            <span className="mono text-muted">{profile.colors[role] ?? '—'}</span>
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {profile.colors.palette.map((c) => (
                          <span key={c} className="chip" title={c}>
                            <span
                              aria-hidden
                              className="mr-1 inline-block h-2.5 w-2.5 rounded-sm"
                              style={{ background: c, border: '1px solid var(--color-border-strong)' }}
                            />
                            <span className="mono">{c}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </Panel>

                  <Panel title="Typography" dense>
                    <div className="flex flex-col gap-2 p-2.5">
                      <div>
                        <span className="label">Families</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.typography.families.map((f) => (
                            <Chip key={f}>
                              <span className="mono">{f}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="label">Sizes (px)</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.typography.sizes.map((f) => (
                            <Chip key={f}>
                              <span className="mono">{f}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="label">Weights</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.typography.weights.map((f) => (
                            <Chip key={f}>
                              <span className="mono">{f}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="label">Line heights</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.typography.lineHeights.map((f) => (
                            <Chip key={f}>
                              <span className="mono">{f}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                    </div>
                  </Panel>

                  <Panel title="Spacing & layout" dense>
                    <div className="flex flex-col gap-2 p-2.5">
                      <div>
                        <span className="label">Common gaps (px)</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.spacing.commonGaps.map((f) => (
                            <Chip key={f}>
                              <span className="mono">{f}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="label">Section padding (px)</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.spacing.sectionPadding.map((f) => (
                            <Chip key={f}>
                              <span className="mono">{f}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Chip>max container {profile.layout.maxContainerWidth ?? 'none'}</Chip>
                        {profile.layout.hasHorizontalOverflow ? (
                          <Chip active>
                            <IconAlert size={10} /> horizontal overflow {profile.layout.overflowPx}px
                          </Chip>
                        ) : (
                          <Chip>no horizontal overflow</Chip>
                        )}
                      </div>
                    </div>
                  </Panel>

                  <Panel title="Accessibility signals" dense>
                    <div className="flex flex-col gap-1.5 p-2.5">
                      <Chip>
                        images missing alt {profile.accessibility.imagesMissingAlt}/{profile.accessibility.imagesTotal}
                      </Chip>
                      <Chip>
                        inputs missing label {profile.accessibility.inputsMissingLabel}/{profile.accessibility.inputsTotal}
                      </Chip>
                      <Chip>small touch targets {profile.accessibility.smallTouchTargets}</Chip>
                      <div>
                        <span className="label">Heading order</span>
                        <div className="flex flex-wrap gap-1">
                          {profile.accessibility.headingOrder.map((h, i) => (
                            <Chip key={`${h}-${i}`}>
                              <span className="mono">{h}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>
                    </div>
                  </Panel>

                  <Panel title="Extracted design tokens" dense>
                    <pre className="max-h-64 overflow-auto p-2.5 text-[10px]">{JSON.stringify(profile.designTokens, null, 2)}</pre>
                  </Panel>
                </div>
              )
            ) : null}

            {tab === 'audits' ? (
              audits.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<IconSpark size={24} />}
                    title="No audits yet"
                    body="Audits combine deterministic measurement with optional AI narrative and produce reviewable, prioritised findings."
                    action={
                      <Link href={`/projects/${projectId}/audit`} className="btn btn-primary btn-sm">
                        Open audit workspace
                      </Link>
                    }
                  />
                </Panel>
              ) : (
                <ul className="flex flex-col gap-2">
                  {audits.slice(0, 12).map((a) => (
                    <li key={a.id} className="panel flex flex-col gap-1.5 p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Chip>{a.scope}</Chip>
                        <Chip>{a.category}</Chip>
                        <StatusPill status={a.status} size="sm" />
                        {a.aiEnhanced ? <Chip active>AI · {a.aiModel}</Chip> : <Chip>deterministic only</Chip>}
                        <span className="mono ml-auto text-[10px] text-muted">{timeAgo(a.createdAt)}</span>
                      </div>
                      {a.summary ? (
                        <p className="whitespace-pre-wrap text-xs text-2">{a.summary}</p>
                      ) : (
                        <p className="text-xs text-muted">No narrative summary — AI was not configured for this audit.</p>
                      )}
                      {a.devicePreset || a.sectionId ? (
                        <span className="mono text-[10px] text-muted">
                          scoped to {a.devicePreset || 'all devices'}
                          {a.sectionId ? ` · section ${a.sectionId.slice(0, 8)}` : ''}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )
            ) : null}

            {tab === 'saved' ? (
              assets.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<IconSave size={24} />}
                    title="Nothing saved"
                    body={`Captures are temporary by default and are purged after ${ttlHours}h. Saving is explicit consent, so nothing is retained silently.`}
                  />
                </Panel>
              ) : (
                <ul className="flex flex-col gap-2">
                  {assets.map((a) => {
                    const meta = a.metadata as {
                      name?: string;
                      width?: number;
                      height?: number;
                      bytes?: number;
                      devicePreset?: string;
                      pageUrl?: string;
                      screenshotId?: string;
                    };
                    return (
                      <li key={a.id} className="panel flex flex-col gap-1 p-2.5">
                        <span className="mono truncate text-xs">{meta.name || a.assetType}</span>
                        <span className="mono truncate text-[10px] text-muted">
                          {a.assetType} · {meta.width ?? '?'}×{meta.height ?? '?'} · {formatBytes(meta.bytes)} · {meta.devicePreset ?? '—'} ·{' '}
                          {timeAgo(a.createdAt)}
                        </span>
                        {meta.screenshotId ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="w-fit"
                            onClick={() => {
                              setActiveId(meta.screenshotId as string);
                              setGridMode(false);
                            }}
                          >
                            <IconImage size={12} /> Open capture
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )
            ) : null}

            {tab === 'assistant' ? (
              <div className="min-h-[420px]">
                <AiChat
                  projectId={projectId}
                  pageId={active?.pageId ?? null}
                  sectionId={selectedSectionId}
                  devicePreset={active?.devicePreset ?? null}
                  variationId={null}
                  onVariationCreated={() => router.refresh()}
                />
              </div>
            ) : null}
          </div>

          <Panel title="Honesty notes" dense>
            <ul className="flex flex-col gap-1.5 p-2.5 text-xs text-2">
              <li className="flex items-start gap-1.5">
                <IconDevice size={12} className="mt-0.5 shrink-0" /> Device presets are emulated viewports with real scale factors and user agents — not
                physical devices.
              </li>
              <li className="flex items-start gap-1.5">
                <IconLayers size={12} className="mt-0.5 shrink-0" /> Section detection is heuristic; confidence is shown for every box.
              </li>
              <li className="flex items-start gap-1.5">
                <IconSpark size={12} className="mt-0.5 shrink-0" /> Findings labelled “estimated” are inferred, not directly measured.
              </li>
              <li className="flex items-start gap-1.5">
                <IconChat size={12} className="mt-0.5 shrink-0" /> The assistant discloses whether a model or the local parser produced its operations.
              </li>
            </ul>
          </Panel>
        </aside>
      </div>

      <Dialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Save as a permanent asset"
        width="max-w-lg"
        description={`Temporary captures are purged after ${ttlHours}h. Saving keeps the object permanently — explicit consent by design.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSaveOpen(false)} disabled={busy === 'save'}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void saveAsset()} loading={busy === 'save'} disabled={busy !== null}>
              <IconSave size={14} /> Save permanently
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Asset name" htmlFor="asset-name" hint="Used in exports and the asset list.">
            <Input id="asset-name" value={assetName} onChange={(e) => setAssetName(e.target.value)} maxLength={160} />
          </Field>
          {active ? (
            <p className="mono text-[10px] text-muted">
              {active.devicePreset} · {active.browserEngine} · {active.captureType} · {active.width}×{active.height} · {active.pageUrl}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
