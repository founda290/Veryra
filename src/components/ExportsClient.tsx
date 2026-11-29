'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Chip, EmptyState, ErrorNote, Field, InfoNote, Panel, Select, Stat, StatusPill, Tabs, formatBytes, timeAgo, useToast } from './ui';
import { IconExport, IconCode, IconImage, IconLayers, IconSave, IconDownload, IconRefresh, IconAlert, IconCheck, IconSpark, IconCopy } from './icons';
import type { ExportRecord } from '@/lib/types';

const AGENTS = [
  { id: 'generic', label: 'Generic coding agent', note: 'Plain instructions, tokens, CSS and findings' },
  { id: 'opencode', label: 'OpenCode', note: 'Handoff formatted for OpenCode sessions' },
  { id: 'codex', label: 'Codex CLI', note: 'Handoff formatted for the Codex CLI' },
  { id: 'claude-code', label: 'Claude Code', note: 'Handoff formatted for Claude Code' },
];

const TYPES: { id: string; label: string; blurb: string; icon: 'code' | 'image' | 'layers' | 'save' }[] = [
  { id: 'markdown', label: 'Markdown report', blurb: 'Findings, evidence, measurements and variation history as a readable document.', icon: 'code' },
  { id: 'json', label: 'JSON design tokens', blurb: 'Measured profile tokens plus applied operations, ready for a design system.', icon: 'code' },
  { id: 'css', label: 'CSS variables & overrides', blurb: 'Custom properties from the profile and the generated override CSS of a variation.', icon: 'code' },
  { id: 'pdf', label: 'PDF report', blurb: 'Paginated report with captures and findings for stakeholders.', icon: 'layers' },
  { id: 'zip', label: 'ZIP agent handoff', blurb: 'Brief, tokens, CSS, findings, captures and agent instructions in one archive.', icon: 'save' },
  { id: 'png', label: 'PNG image(s)', blurb: 'Lossless captures or variation previews.', icon: 'image' },
  { id: 'jpeg', label: 'JPEG image(s)', blurb: 'Compressed captures for documents and email.', icon: 'image' },
  { id: 'webp', label: 'WebP image(s)', blurb: 'Modern web format with good compression.', icon: 'image' },
  { id: 'avif', label: 'AVIF image(s)', blurb: 'Highest compression; slower to encode.', icon: 'image' },
];

type Tab = 'create' | 'history' | 'assets';

export function ExportsClient({
  projectId,
  projectName,
  projectDescription,
  ttlHours,
  imageFormats,
  scans,
  pages,
  variations,
  screenshots,
  assets,
  exportsList,
  initialVariationId,
}: {
  projectId: string;
  projectName: string;
  projectDescription: string;
  ttlHours: number;
  imageFormats: string[];
  scans: { id: string; sourceUrl: string; status: string; createdAt: string }[];
  pages: { id: string; url: string; status: string; title: string | null }[];
  variations: { id: string; name: string; direction: string; status: string; revision: number; pageId: string }[];
  screenshots: {
    id: string;
    pageId: string;
    kind: string;
    devicePreset: string;
    captureType: string;
    width: number;
    height: number;
    saved: boolean;
    name: string | null;
    createdAt: string;
  }[];
  assets: { id: string; assetType: string; metadata: Record<string, unknown>; createdAt: string }[];
  exportsList: ExportRecord[];
  initialVariationId: string | null;
}) {
  const { push } = useToast();

  const [tab, setTab] = useState<Tab>('create');
  const [exportType, setExportType] = useState('markdown');
  const [scope, setScope] = useState<'project' | 'scan' | 'page' | 'variation' | 'selection'>('project');
  const [scanId, setScanId] = useState(scans[0]?.id ?? '');
  const [pageId, setPageId] = useState(pages[0]?.id ?? '');
  const [variationId, setVariationId] = useState(initialVariationId ?? variations[0]?.id ?? '');
  const [selected, setSelected] = useState<string[]>([]);
  const [agent, setAgent] = useState('generic');
  const [includeScreenshots, setIncludeScreenshots] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [records, setRecords] = useState<ExportRecord[]>(exportsList);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isImage = ['png', 'jpeg', 'webp', 'avif'].includes(exportType);
  const isZip = exportType === 'zip';
  const imageOnly = screenshots.filter((s) => s.kind !== 'thumbnail');
  const scopeShots = useMemo(() => {
    if (scope === 'page') return imageOnly.filter((s) => s.pageId === pageId);
    if (scope === 'selection') return imageOnly.filter((s) => selected.includes(s.id));
    return imageOnly;
  }, [scope, pageId, selected, imageOnly]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${projectId}/exports`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      setRecords(json.exports as ExportRecord[]);
      const pending = (json.exports as ExportRecord[]).filter((e) => e.status === 'pending');
      if (!pending.length && pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    } catch {
      /* polling is best-effort */
    }
  }, [projectId]);

  useEffect(() => {
    if (records.some((r) => r.status === 'pending') && !pollRef.current) {
      pollRef.current = setInterval(() => void refresh(), 2500);
    }
    return () => {
      if (pollRef.current && !records.some((r) => r.status === 'pending')) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [records, refresh]);

  useEffect(
    () => () => {
      if (pollRef.current) clearInterval(pollRef.current);
    },
    [],
  );

  async function create() {
    setError(null);
    if (isImage && !scopeShots.length) {
      setError('No screenshots in the selected scope — image exports need at least one capture.');
      return;
    }
    if (scope === 'variation' && !variationId) {
      setError('Choose a variation for this export.');
      return;
    }
    if (scope === 'page' && !pageId) {
      setError('Choose a page for this export.');
      return;
    }
    if (scope === 'selection' && !selected.length) {
      setError('Select at least one screenshot.');
      return;
    }
    setBusy(true);
    try {
      const body: Record<string, unknown> = { exportType, agent, includeScreenshots };
      if (scope === 'scan' && scanId) body.scanId = scanId;
      if (scope === 'page' && pageId) body.pageId = pageId;
      if (scope === 'variation' && variationId) body.variationId = variationId;
      if (scope === 'selection') body.screenshotIds = selected.slice(0, 60);
      if (isImage) body.format = exportType;
      if (scopeShots.length > 60) body.screenshotIds = scopeShots.slice(0, 60).map((s) => s.id);

      const res = await fetch(`/api/projects/${projectId}/exports`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Export request failed (HTTP ${res.status})`);
      push(`${exportType} export queued — building in a background job`, 'ok');
      setTab('history');
      await refresh();
      if (!pollRef.current) pollRef.current = setInterval(() => void refresh(), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export request failed.');
    } finally {
      setBusy(false);
    }
  }

  function toggleShot(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 60 ? prev : [...prev, id]));
  }

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Exports</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Take the work with you</h1>
          <p className="max-w-2xl text-sm text-2">
            {projectName}
            {projectDescription ? ` · ${projectDescription}` : ''} — reports, tokens, CSS, PDFs, images and a coding-agent handoff. Exports are generated by
            background jobs and expire after {ttlHours}h.
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void refresh()}>
          <IconRefresh size={14} /> Refresh
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Exports" value={records.length} hint={`${records.filter((r) => r.status === 'ready').length} ready`} />
        <Stat
          label="Pending"
          value={records.filter((r) => r.status === 'pending').length}
          tone={records.some((r) => r.status === 'pending') ? 'warn' : 'ok'}
          hint="background jobs"
        />
        <Stat
          label="Failed"
          value={records.filter((r) => r.status === 'failed').length}
          tone={records.some((r) => r.status === 'failed') ? 'bad' : 'ok'}
          hint="errors are reported verbatim"
        />
        <Stat label="Available captures" value={imageOnly.length} hint={`${assets.length} saved assets`} />
      </div>

      {error ? <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote> : null}

      <Tabs<Tab>
        ariaLabel="Export sections"
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'create', label: 'Create export' },
          { id: 'history', label: 'History', count: records.length },
          { id: 'assets', label: 'Saved assets', count: assets.length },
        ]}
      />

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex flex-col gap-3">
        {tab === 'create' ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
            <div className="flex min-w-0 flex-col gap-3">
              <Panel title="1 · Choose a format">
                <ul className="grid gap-2 sm:grid-cols-2">
                  {TYPES.map((t) => {
                    const Icon = t.icon === 'code' ? IconCode : t.icon === 'image' ? IconImage : t.icon === 'layers' ? IconLayers : IconSave;
                    const activeType = exportType === t.id;
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setExportType(t.id);
                            if (['png', 'jpeg', 'webp', 'avif'].includes(t.id) && scope === 'project') setScope('selection');
                          }}
                          aria-pressed={activeType}
                          className="panel w-full p-3 text-left transition-colors"
                          style={{ borderColor: activeType ? 'var(--color-accent)' : undefined, background: activeType ? 'var(--color-surface-2)' : undefined }}
                        >
                          <span className="flex items-center gap-2">
                            <Icon size={15} />
                            <span className="text-sm">{t.label}</span>
                            {activeType ? <IconCheck size={13} className="ml-auto" /> : null}
                          </span>
                          <span className="mt-1 block text-xs text-2">{t.blurb}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Panel>

              <Panel title="2 · Choose a scope">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    {(['project', 'scan', 'page', 'variation', 'selection'] as const).map((s) => (
                      <Chip key={s} active={scope === s} onClick={() => setScope(s)}>
                        {s === 'project'
                          ? 'Whole project'
                          : s === 'scan'
                            ? 'One scan'
                            : s === 'page'
                              ? 'One page'
                              : s === 'variation'
                                ? 'One variation'
                                : `Selected captures (${selected.length})`}
                      </Chip>
                    ))}
                  </div>

                  {scope === 'scan' ? (
                    <Field label="Scan" htmlFor="ex-scan">
                      <Select id="ex-scan" value={scanId} onChange={(e) => setScanId(e.target.value)}>
                        {scans.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.status} · {s.sourceUrl.replace(/^https?:\/\//, '').slice(0, 44)} · {timeAgo(s.createdAt)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ) : null}

                  {scope === 'page' ? (
                    <Field label="Page" htmlFor="ex-page">
                      <Select id="ex-page" value={pageId} onChange={(e) => setPageId(e.target.value)}>
                        {pages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title || p.url.replace(/^https?:\/\//, '').slice(0, 48)}
                            {p.status !== 'captured' ? ` (${p.status})` : ''}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ) : null}

                  {scope === 'variation' ? (
                    <Field label="Variation" htmlFor="ex-variation" hint="Includes the generated CSS, operation history and rendered preview.">
                      <Select id="ex-variation" value={variationId} onChange={(e) => setVariationId(e.target.value)}>
                        {variations.length === 0 ? <option value="">No variations yet</option> : null}
                        {variations.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} · {v.direction} · rev {v.revision}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ) : null}

                  {scope === 'selection' || isImage ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="label">Captures ({scopeShots.length} in scope)</span>
                        <Button variant="ghost" size="sm" onClick={() => setSelected(scopeShots.slice(0, 60).map((s) => s.id))}>
                          Select first 60
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
                          Clear
                        </Button>
                        <span className="mono ml-auto text-[10px] text-muted">{selected.length}/60 selected</span>
                      </div>
                      {scopeShots.length === 0 ? (
                        <p className="text-xs text-muted">
                          No captures in this scope. Image exports need real captures — Veyra will not generate placeholder images.
                        </p>
                      ) : (
                        <ul className="grid max-h-72 grid-cols-2 gap-2 overflow-auto sm:grid-cols-3 lg:grid-cols-4">
                          {scopeShots.map((s) => (
                            <li key={s.id}>
                              <button
                                type="button"
                                onClick={() => toggleShot(s.id)}
                                aria-pressed={selected.includes(s.id)}
                                className="panel w-full overflow-hidden text-left transition-colors"
                                style={{ borderColor: selected.includes(s.id) ? 'var(--color-accent)' : undefined }}
                              >
                                <img
                                  src={`/api/screenshots/${s.id}/image?thumb=1`}
                                  alt=""
                                  loading="lazy"
                                  className="block aspect-video w-full object-cover object-top"
                                  style={{ background: 'var(--color-bg)' }}
                                />
                                <span className="flex flex-col gap-0.5 px-2 py-1.5">
                                  <span className="mono truncate text-[10px]">{s.devicePreset}</span>
                                  <span className="mono truncate text-[10px] text-muted">
                                    {s.kind} · {s.captureType} · {s.width}×{s.height}
                                  </span>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-3 border-t pt-3" style={{ borderColor: 'var(--color-border)' }}>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={includeScreenshots} onChange={(e) => setIncludeScreenshots(e.target.checked)} />
                      Include capture images in the archive/report
                    </label>
                    {isZip ? (
                      <div className="flex min-w-[220px] flex-1 flex-col gap-1.5">
                        <label htmlFor="ex-agent" className="label">
                          Target coding agent
                        </label>
                        <Select id="ex-agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
                          {AGENTS.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.label} — {a.note}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ) : null}
                  </div>
                </div>
              </Panel>
            </div>

            <aside className="flex min-w-0 flex-col gap-3">
              <Panel title="3 · Generate">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    <Chip active>{exportType}</Chip>
                    <Chip>{scope}</Chip>
                    {isZip ? <Chip>{agent}</Chip> : null}
                    <Chip>{includeScreenshots ? 'with images' : 'text only'}</Chip>
                    <Chip>{isImage ? `${scopeShots.length} image(s)` : '1 document'}</Chip>
                  </div>
                  <Button variant="primary" size="lg" onClick={() => void create()} loading={busy} disabled={busy}>
                    <IconExport size={16} /> Generate export
                  </Button>
                  <p className="text-xs text-muted">
                    Exports run as background jobs (type <span className="mono">export-generation</span>) with retries and a dead-letter path. Files are stored
                    for {ttlHours}h, then purged; download links are private and never cached by a shared cache.
                  </p>
                </div>
              </Panel>

              <Panel title="What goes inside" dense>
                <ul className="flex flex-col gap-1.5 p-2.5 text-xs text-2">
                  <li className="flex items-start gap-1.5">
                    <IconLayers size={12} className="mt-0.5 shrink-0" /> Measured design profile tokens (colours, type scale, spacing, layout, accessibility
                    signals).
                  </li>
                  <li className="flex items-start gap-1.5">
                    <IconSpark size={12} className="mt-0.5 shrink-0" /> Findings with evidence, priority and confidence basis — estimated findings are labelled
                    as such.
                  </li>
                  <li className="flex items-start gap-1.5">
                    <IconCode size={12} className="mt-0.5 shrink-0" /> Variation CSS overrides and the ordered operation history, including reasons.
                  </li>
                  <li className="flex items-start gap-1.5">
                    <IconImage size={12} className="mt-0.5 shrink-0" /> Captures and rendered previews with their device, engine and dimension metadata.
                  </li>
                  <li className="flex items-start gap-1.5">
                    <IconCopy size={12} className="mt-0.5 shrink-0" />{' '}
                    {isZip
                      ? `Agent instructions tailored to ${AGENTS.find((a) => a.id === agent)?.label}.`
                      : 'A provenance section listing what was measured versus inferred.'}
                  </li>
                </ul>
              </Panel>

              <InfoNote>
                Exports describe what Veyra measured and generated. They never claim to have modified a repository, deployed a change or written files into your
                codebase — the ZIP is a handoff brief for your own agent or engineer.
              </InfoNote>
            </aside>
          </div>
        ) : null}

        {tab === 'history' ? (
          records.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconExport size={26} />}
                title="No exports yet"
                body="Generate a report, token file, CSS bundle, PDF, image set or agent handoff."
                action={
                  <Button variant="primary" onClick={() => setTab('create')}>
                    <IconExport size={15} /> Create an export
                  </Button>
                }
              />
            </Panel>
          ) : (
            <Panel dense>
              <div className="overflow-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Status</th>
                      <th>File</th>
                      <th>Size</th>
                      <th>Scope</th>
                      <th>Created</th>
                      <th>Expires</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r) => {
                      const opts = (r.options ?? {}) as { variationId?: string; pageId?: string; scanId?: string; agent?: string; screenshotIds?: string[] };
                      const scopeLabel = opts.variationId
                        ? `variation ${opts.variationId.slice(0, 8)}`
                        : opts.pageId
                          ? `page ${opts.pageId.slice(0, 8)}`
                          : opts.scanId
                            ? `scan ${opts.scanId.slice(0, 8)}`
                            : opts.screenshotIds?.length
                              ? `${opts.screenshotIds.length} capture(s)`
                              : 'project';
                      return (
                        <tr key={r.id}>
                          <td className="mono text-xs">
                            {r.exportType}
                            {opts.agent ? ` · ${opts.agent}` : ''}
                          </td>
                          <td>
                            <StatusPill status={r.status} size="sm" />
                          </td>
                          <td className="mono max-w-[26ch] truncate text-xs" title={r.fileName ?? undefined}>
                            {r.fileName ?? '—'}
                          </td>
                          <td className="mono text-xs">{formatBytes(r.bytes)}</td>
                          <td className="mono text-xs">{scopeLabel}</td>
                          <td className="mono text-xs">{timeAgo(r.createdAt)}</td>
                          <td className="mono text-xs">{timeAgo(r.expiresAt)}</td>
                          <td>
                            {r.status === 'ready' ? (
                              <a className="btn btn-secondary btn-sm" href={`/api/exports/${r.id}/download`}>
                                <IconDownload size={13} /> Download
                              </a>
                            ) : r.status === 'pending' ? (
                              <span className="mono text-[10px] text-muted">building…</span>
                            ) : (
                              <span className="mono text-[10px]" style={{ color: 'var(--color-error)' }} title={r.error ?? undefined}>
                                failed
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {records.some((r) => r.status === 'failed') ? (
                <div className="flex flex-col gap-1.5 border-t p-2.5" style={{ borderColor: 'var(--color-border)' }}>
                  {records
                    .filter((r) => r.status === 'failed')
                    .map((r) => (
                      <p key={r.id} className="mono flex items-start gap-1.5 text-[10px]" style={{ color: 'var(--color-error)' }}>
                        <IconAlert size={11} className="mt-0.5 shrink-0" /> {r.exportType}: {r.error || 'no error detail recorded'}
                      </p>
                    ))}
                </div>
              ) : null}
            </Panel>
          )
        ) : null}

        {tab === 'assets' ? (
          assets.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconSave size={26} />}
                title="No saved assets"
                body={`Captures are temporary by default (${ttlHours}h TTL for exports, 24h for captures). Save one from the inspect workspace to keep it.`}
              />
            </Panel>
          ) : (
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
              {assets.map((a) => {
                const meta = a.metadata as {
                  name?: string;
                  width?: number;
                  height?: number;
                  bytes?: number;
                  devicePreset?: string;
                  screenshotId?: string;
                  pageUrl?: string;
                };
                return (
                  <li key={a.id} className="panel flex flex-col gap-1.5 p-2.5">
                    <span className="mono truncate text-xs">{meta.name || a.assetType}</span>
                    <span className="mono truncate text-[10px] text-muted">
                      {meta.width ?? '?'}×{meta.height ?? '?'} · {formatBytes(meta.bytes)} · {meta.devicePreset ?? '—'}
                    </span>
                    <span className="mono truncate text-[10px] text-muted">{meta.pageUrl ?? ''}</span>
                    <span className="mono text-[10px] text-muted">saved {timeAgo(a.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </div>

      <Panel title="Supported image formats" dense>
        <div className="flex flex-wrap gap-1.5 p-2.5">
          {imageFormats.map((f) => (
            <Chip key={f} active={exportType === f}>
              <span className="mono">{f}</span>
            </Chip>
          ))}
          <span className="mono ml-auto text-[10px] text-muted">re-encoded with sharp · quality 90–92 · no upscaling</span>
        </div>
      </Panel>
    </div>
  );
}
