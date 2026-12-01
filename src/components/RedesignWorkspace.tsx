'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  PriorityBadge,
  Select,
  Stat,
  StatusPill,
  Tabs,
  Textarea,
  timeAgo,
  useConfirm,
  useToast,
} from './ui';
import { CompareSlider } from './CompareSlider';
import { ScreenshotViewer } from './ScreenshotViewer';
import { AiChat } from './AiChat';
import {
  IconSliders,
  IconPlus,
  IconSpark,
  IconUndo,
  IconRedo,
  IconTrash,
  IconCopy,
  IconRefresh,
  IconCompare,
  IconCode,
  IconChat,
  IconAlert,
  IconLayers,
  IconSave,
  IconCheck,
  IconDownload,
} from './icons';
import type { DevicePreset } from '@/lib/devices';
import type { DesignOperation, DesignProfile, DesignVariation, DiscoveredPage, PageSection, Recommendation, Screenshot } from '@/lib/types';

const imageUrl = (id: string) => `/api/screenshots/${id}/image`;

/** Operations that style a variation. The four control operations are handled by dedicated endpoints. */
const STYLE_OPERATIONS = [
  'set_color',
  'set_background',
  'set_font',
  'set_typography',
  'set_spacing',
  'set_border_radius',
  'set_shadow',
  'set_layout',
  'set_alignment',
  'set_container_width',
] as const;

const TARGETS = ['body', 'header', 'navbar', 'hero', 'main', 'section', 'footer', 'buttons', 'cards', 'headings', 'text', 'links', 'images'];

const CHANGE_SCHEMA: Record<string, { key: string; kind: 'colour' | 'number' | 'text' | 'select'; options?: string[]; hint?: string }[]> = {
  set_color: [
    { key: 'color', kind: 'colour', hint: 'Text colour' },
    { key: 'backgroundColor', kind: 'colour', hint: 'Background colour' },
    { key: 'borderColor', kind: 'colour', hint: 'Border colour' },
  ],
  set_background: [
    { key: 'backgroundColor', kind: 'colour' },
    { key: 'background', kind: 'text', hint: 'Any CSS background shorthand' },
    { key: 'backgroundImage', kind: 'text', hint: 'e.g. linear-gradient(180deg,#101310,#202621)' },
  ],
  set_font: [
    {
      key: 'fontFamily',
      kind: 'select',
      options: [
        'Inter',
        'Manrope',
        'Geist',
        'Roboto',
        'Open Sans',
        'Lato',
        'Montserrat',
        'Poppins',
        'Source Sans 3',
        'Work Sans',
        'DM Sans',
        'Public Sans',
        'IBM Plex Sans',
        'Space Grotesk',
        'Fraunces',
        'Playfair Display',
        'Georgia',
        'system-ui',
        'serif',
        'monospace',
      ],
    },
  ],
  set_typography: [
    {
      key: 'fontFamily',
      kind: 'select',
      options: [
        'Inter',
        'Manrope',
        'Geist',
        'Roboto',
        'Open Sans',
        'Lato',
        'Montserrat',
        'Poppins',
        'Source Sans 3',
        'Work Sans',
        'DM Sans',
        'Public Sans',
        'IBM Plex Sans',
        'Space Grotesk',
        'Fraunces',
        'Playfair Display',
        'Georgia',
        'system-ui',
        'serif',
        'monospace',
      ],
    },
    { key: 'fontSize', kind: 'number', hint: 'px' },
    { key: 'fontWeight', kind: 'select', options: ['100', '200', '300', '400', '500', '600', '700', '800', '900'] },
    { key: 'lineHeight', kind: 'number', hint: '0.8–3 (unitless)' },
    { key: 'letterSpacing', kind: 'number', hint: 'px' },
  ],
  set_spacing: [
    { key: 'padding', kind: 'number', hint: 'px' },
    { key: 'paddingTop', kind: 'number', hint: 'px' },
    { key: 'paddingBottom', kind: 'number', hint: 'px' },
    { key: 'margin', kind: 'number', hint: 'px' },
    { key: 'gap', kind: 'number', hint: 'px' },
  ],
  set_border_radius: [{ key: 'borderRadius', kind: 'number', hint: 'px' }],
  set_shadow: [{ key: 'boxShadow', kind: 'text', hint: 'e.g. 0 12px 32px rgba(16,19,16,0.18)' }],
  set_layout: [
    { key: 'columns', kind: 'select', options: ['1', '2', '3', '4'] },
    { key: 'display', kind: 'select', options: ['block', 'flex', 'grid', 'inline-flex'] },
  ],
  set_alignment: [
    { key: 'textAlign', kind: 'select', options: ['left', 'center', 'right', 'justify'] },
    { key: 'alignItems', kind: 'select', options: ['flex-start', 'center', 'flex-end', 'stretch', 'baseline'] },
    { key: 'justifyContent', kind: 'select', options: ['flex-start', 'center', 'flex-end', 'space-between', 'space-around'] },
  ],
  set_container_width: [{ key: 'maxWidth', kind: 'number', hint: '320–1920 px' }],
};

type Tab = 'lab' | 'history' | 'css' | 'assistant' | 'findings';

export function RedesignWorkspace({
  projectId,
  projectName,
  devices,
  ai,
  pages,
  selectedPageId,
  page,
  baselineCaptures,
  previews,
  sections,
  profile,
  recommendations,
  variations,
  variationOperationCounts,
  selectedVariationId,
  operations,
  initialSectionId,
  hasHtmlSnapshot,
}: {
  projectId: string;
  projectName: string;
  devices: DevicePreset[];
  operationTypes: string[];
  ai: {
    configured: boolean;
    routing: Record<string, string | null>;
    providers: { id: string; name: string; circuitOpen: boolean; models: { id: string }[] }[];
  };
  pages: DiscoveredPage[];
  selectedPageId: string | null;
  page: DiscoveredPage | null;
  baselineCaptures: Screenshot[];
  previews: Screenshot[];
  sections: PageSection[];
  profile: DesignProfile | null;
  recommendations: Recommendation[];
  variations: DesignVariation[];
  variationOperationCounts: { id: string; count: number }[];
  selectedVariationId: string | null;
  operations: DesignOperation[];
  initialSectionId: string | null;
  hasHtmlSnapshot: boolean;
}) {
  const router = useRouter();
  const { push } = useToast();
  const { confirm, dialog } = useConfirm();

  const [variationId, setVariationId] = useState<string | null>(selectedVariationId);
  const [pageId, setPageId] = useState<string | null>(selectedPageId);
  const [devicePreset, setDevicePreset] = useState<string>('desktop-1440');
  const [sectionId, setSectionId] = useState<string | null>(initialSectionId);
  const [tab, setTab] = useState<Tab>('lab');
  const [busy, setBusy] = useState<null | 'create' | 'generate' | 'apply' | 'render' | 'history' | 'delete' | 'rename' | 'duplicate'>(null);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [css, setCss] = useState<string>('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDirection, setNewDirection] = useState('');
  const [newRationale, setNewRationale] = useState('');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [compareMode, setCompareMode] = useState(true);
  const [zoomMode, setZoomMode] = useState(false);

  // operation editor state
  const [opType, setOpType] = useState<string>('set_color');
  const [opTarget, setOpTarget] = useState('hero');
  const [opTargetCustom, setOpTargetCustom] = useState('');
  const [opChanges, setOpChanges] = useState<Record<string, string>>({});
  const [opReason, setOpReason] = useState('');
  const [batch, setBatch] = useState<{ operation: string; target: string; changes: Record<string, string | number>; reason?: string }[]>([]);

  const variation = useMemo(() => variations.find((v) => v.id === variationId) ?? null, [variations, variationId]);
  const appliedOps = useMemo(
    () => operations.filter((o) => o.operationOrder <= (variation?.undoPointer ?? 0)).sort((a, b) => a.operationOrder - b.operationOrder),
    [operations, variation],
  );
  const undoneOps = useMemo(
    () => operations.filter((o) => o.operationOrder > (variation?.undoPointer ?? 0)).sort((a, b) => a.operationOrder - b.operationOrder),
    [operations, variation],
  );

  const baseline = useMemo(
    () =>
      baselineCaptures.find((s) => s.devicePreset === devicePreset && s.captureType === 'full-page') ||
      baselineCaptures.find((s) => s.devicePreset === devicePreset) ||
      baselineCaptures[0] ||
      null,
    [baselineCaptures, devicePreset],
  );

  const preview = useMemo(() => {
    const mine = previews.filter((s) => (s.metadata as { variationId?: string } | null)?.variationId === variationId);
    const forDevice = mine.find((s) => s.devicePreset === devicePreset);
    const latest = [...mine].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
    return forDevice ?? latest;
  }, [previews, variationId, devicePreset]);

  // No variation selected ⇒ no CSS to show; derived rather than stored so the
  // fetch effect never has to set state synchronously.
  const cssText = variationId ? css : '';

  const sectionTargets = useMemo(() => Array.from(new Set(sections.map((s) => s.sectionType))), [sections]);
  const accepted = useMemo(() => recommendations.filter((r) => r.status === 'accepted'), [recommendations]);

  // Load the generated CSS whenever the variation or its history changes.
  useEffect(() => {
    let cancelled = false;
    if (!variationId) return;
    void (async () => {
      try {
        const res = await fetch(`/api/variations/${variationId}/css`, { cache: 'no-store' });
        const text = await res.text();
        if (!cancelled) setCss(res.ok ? text : '');
      } catch {
        if (!cancelled) setCss('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [variationId, operations.length, variation?.undoPointer, variation?.revision]);

  // Adjust to server-provided selection during render, not in an effect.
  const [lastSelectedVariationId, setLastSelectedVariationId] = useState(selectedVariationId);
  if (selectedVariationId !== lastSelectedVariationId) {
    setLastSelectedVariationId(selectedVariationId);
    if (selectedVariationId) setVariationId(selectedVariationId);
  }
  const [lastSelectedPageId, setLastSelectedPageId] = useState(selectedPageId);
  if (selectedPageId !== lastSelectedPageId) {
    setLastSelectedPageId(selectedPageId);
    if (selectedPageId) setPageId(selectedPageId);
  }

  // Keep the URL shareable.
  useEffect(() => {
    const params = new URLSearchParams();
    if (variationId) params.set('variationId', variationId);
    if (pageId) params.set('pageId', pageId);
    router.replace(`/projects/${projectId}/redesign?${params.toString()}`, { scroll: false });
  }, [router, projectId, variationId, pageId]);

  const call = useCallback(async (url: string, init: RequestInit, kind: typeof busy) => {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(url, init);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `${init.method || 'GET'} ${url} failed (HTTP ${res.status})`);
      return json;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
      return null;
    } finally {
      setBusy(null);
    }
  }, []);

  async function createVariation(generate = false) {
    if (!pageId) {
      setError('Select a captured page first.');
      return;
    }
    const body = generate
      ? { pageId, generateAlternatives: true }
      : { pageId, name: newName.trim() || 'Untitled variation', direction: newDirection.trim() || undefined, rationale: newRationale.trim() || undefined };
    const json = await call(
      `/api/projects/${projectId}/variations`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      generate ? 'generate' : 'create',
    );
    if (!json) return;
    if (generate) {
      push(`${json.variations?.length ?? 0} rule-based direction(s) created (derived from measured values, not AI)`, 'ok');
    } else {
      push('Variation created — apply operations or ask the assistant', 'ok');
      setCreateOpen(false);
      setNewName('');
      setNewDirection('');
      setNewRationale('');
    }
    if (json.variation?.id) setVariationId(json.variation.id);
    else if (json.variations?.[0]?.id) setVariationId(json.variations[0].id);
    router.refresh();
  }

  async function applyOperations() {
    if (!variationId) return;
    const payload = batch.length
      ? batch
      : ([buildOperation()].filter(Boolean) as { operation: string; target: string; changes: Record<string, string | number>; reason?: string }[]);
    if (!payload.length) {
      setError('Add at least one change before applying.');
      return;
    }
    const json = await call(
      `/api/variations/${variationId}/operations`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operations: payload, devicePreset, render: true }),
      },
      'apply',
    );
    if (!json) return;
    if (json.rejected?.length) push(`${json.rejected.length} operation(s) rejected by the schema validator`, 'error');
    if (json.applied?.length) push(`${json.applied.length} operation(s) applied — preview render queued`, 'ok');
    setBatch([]);
    setOpChanges({});
    setOpReason('');
    setRenderError(json.previewError || null);
    router.refresh();
  }

  function buildOperation() {
    const target = opTarget === 'custom' ? opTargetCustom.trim() : opTarget;
    if (!target) return null;
    const changes: Record<string, string | number> = {};
    for (const field of CHANGE_SCHEMA[opType] || []) {
      const raw = opChanges[field.key];
      if (raw === undefined || raw === '') continue;
      changes[field.key] = field.kind === 'number' ? Number(raw) : raw;
    }
    if (!Object.keys(changes).length) return null;
    return { operation: opType, target, changes, reason: opReason.trim() || undefined };
  }

  async function renderPreview() {
    if (!variationId) return;
    setRenderError(null);
    const json = await call(
      `/api/variations/${variationId}/preview`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ devicePreset }),
      },
      'render',
    );
    if (!json) return;
    if (json.error) {
      // Honest failure: the preview was not rendered.
      setRenderError(`${json.error}${json.detail ? ` — ${json.detail}` : ''}`);
      push('Preview render failed — see the note above', 'error');
      return;
    }
    push(`Preview rendered at ${devicePreset} (${json.preview?.width}×${json.preview?.height})`, 'ok');
    router.refresh();
  }

  async function history(action: 'undo' | 'redo' | 'restore', order?: number) {
    if (!variationId) return;
    const json = await call(
      `/api/variations/${variationId}/history`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, order }),
      },
      'history',
    );
    if (!json) return;
    push(`${action}${typeof order === 'number' ? ` to revision ${order}` : ''} — preview re-render queued`, 'ok');
    router.refresh();
  }

  async function removeVariation(v: DesignVariation) {
    const ok = await confirm(
      `Delete "${v.name}"?`,
      `${variationOperationCounts.find((c) => c.id === v.id)?.count ?? 0} recorded operation(s) and its preview object will be removed.`,
    );
    if (!ok) return;
    const json = await call(`/api/variations/${v.id}`, { method: 'DELETE' }, 'delete');
    if (!json) return;
    push('Variation deleted', 'ok');
    if (variationId === v.id) setVariationId(null);
    router.refresh();
  }

  async function duplicateVariation(v: DesignVariation) {
    const json = await call(
      `/api/variations/${v.id}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ duplicate: true }),
      },
      'duplicate',
    );
    if (!json) return;
    push(`Duplicated as "${json.variation.name}"`, 'ok');
    setVariationId(json.variation.id);
    router.refresh();
  }

  async function renameVariation() {
    if (!variationId) {
      setError('Select a variation to rename.');
      return;
    }
    if (!renameValue.trim()) {
      setError('Enter a new name for this variation.');
      return;
    }
    const json = await call(
      `/api/variations/${variationId}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: renameValue.trim() }),
      },
      'rename',
    );
    if (!json) return;
    push('Renamed', 'ok');
    setRenameOpen(false);
    router.refresh();
  }

  async function proposeFromFinding(rec: Recommendation) {
    if (!pageId) {
      setError('Select a captured page first.');
      return;
    }
    const direction = `${rec.category}: ${rec.description.slice(0, 60)}`;
    const json = await call(
      `/api/projects/${projectId}/variations`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          pageId,
          name: `Fix · ${rec.category}`,
          direction,
          rationale: rec.recommendation || rec.description,
          generateAlternatives: false,
        }),
      },
      'create',
    );
    if (!json?.variation?.id) return;
    setVariationId(json.variation.id);
    push('Variation created from the accepted finding — apply operations or ask the assistant', 'ok');
    router.refresh();
  }

  const canUndo = (variation?.undoPointer ?? 0) > 0;
  const canRedo = undoneOps.length > 0;

  if (!pages.length || !page) {
    return (
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
        <Panel>
          <EmptyState
            icon={<IconSliders size={28} />}
            title="Nothing to redesign yet"
            body="The redesign lab works on a captured HTML snapshot. Run a scan first — previews are rendered from that snapshot with generated CSS overrides, never against the live site."
            action={
              <Link href={`/projects/${projectId}/scan`} className="btn btn-primary">
                <IconSliders size={15} /> Start a scan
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
          <span className="label">Redesign lab</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Isolated variations</h1>
          <p className="max-w-2xl text-sm text-2">
            {projectName} · {page.title || page.url} — changes are applied to a captured snapshot in an isolated preview. The original website is never
            modified.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor="rw-page" className="sr-only">
            Page
          </label>
          <Select
            id="rw-page"
            className="w-auto max-w-[220px]"
            value={pageId ?? ''}
            onChange={(e) => {
              setPageId(e.target.value || null);
              setVariationId(null);
            }}
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id} disabled={p.status !== 'captured'}>
                {p.title || p.url.replace(/^https?:\/\//, '').slice(0, 38)}
                {/* A page with no capture cannot be redesigned — label the reason
                    rather than offering a row that silently refuses. */}
                {p.status !== 'captured' ? ` (${p.status})` : ''}
              </option>
            ))}
          </Select>
          <label htmlFor="rw-device" className="sr-only">
            Device preset
          </label>
          <Select id="rw-device" className="w-auto" value={devicePreset} onChange={(e) => setDevicePreset(e.target.value)}>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <IconPlus size={14} /> New variation
          </Button>
        </div>
      </header>

      {!hasHtmlSnapshot ? (
        <InfoNote tone="warn">
          No HTML snapshot is stored for this page, so previews cannot be rendered. Snapshots are saved during capture — re-run the scan for this page.
        </InfoNote>
      ) : null}

      {error ? <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote> : null}
      {renderError ? (
        <ErrorNote onDismiss={() => setRenderError(null)}>
          <strong>Preview not rendered.</strong> {renderError}
        </ErrorNote>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Variations" value={variations.length} hint={`${variations.filter((v) => v.status === 'rendered').length} rendered`} />
        <Stat label="Operations" value={operations.length} hint={`${appliedOps.length} applied · ${undoneOps.length} undone`} />
        <Stat label="Revision" value={variation?.revision ?? 0} hint={variation ? `pointer ${variation.undoPointer}` : 'no variation selected'} />
        <Stat
          label="Baseline"
          value={baseline ? `${baseline.width}×${baseline.height}` : 'none'}
          hint={baseline ? `${baseline.devicePreset} · ${baseline.browserEngine}` : 'no capture for this device'}
        />
        <Stat
          label="Preview"
          value={preview ? `${preview.width}×${preview.height}` : 'none'}
          tone={preview ? 'ok' : undefined}
          hint={preview ? `rendered ${timeAgo(preview.createdAt)}` : 'not rendered yet'}
        />
        <Stat
          label="Accepted findings"
          value={accepted.length}
          tone={accepted.length ? 'ok' : undefined}
          hint={`${recommendations.length} total for this page`}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,290px)_minmax(0,1fr)_minmax(0,340px)]">
        {/* ------------------------------------------------- variation list */}
        <aside className="flex min-w-0 flex-col gap-3">
          <Panel
            title={`Variations (${variations.length})`}
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void createVariation(true)}
                loading={busy === 'generate'}
                disabled={busy !== null}
                title="Generate rule-based directions from the measured profile"
              >
                <IconSpark size={13} /> Propose
              </Button>
            }
          >
            {variations.length === 0 ? (
              <EmptyState
                icon={<IconSliders size={24} />}
                title="No variations"
                body="Create one manually, ask the assistant, or generate rule-based directions from the measured profile."
                action={
                  <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                    <IconPlus size={13} /> New variation
                  </Button>
                }
              />
            ) : (
              <ul className="flex flex-col divide-y" style={{ borderColor: 'var(--color-border)' }}>
                {variations.map((v) => (
                  <li key={v.id}>
                    <div className="flex flex-col gap-1.5 px-2.5 py-2" style={{ background: v.id === variationId ? 'var(--color-surface-2)' : undefined }}>
                      <button
                        type="button"
                        className="flex min-w-0 flex-col gap-0.5 text-left"
                        onClick={() => setVariationId(v.id)}
                        aria-current={v.id === variationId}
                      >
                        <span className="truncate text-sm">{v.name}</span>
                        <span className="mono truncate text-[10px] text-muted">{v.direction}</span>
                      </button>
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusPill status={v.status} size="sm" />
                        <Chip>r{v.revision}</Chip>
                        <Chip>{variationOperationCounts.find((c) => c.id === v.id)?.count ?? 0} ops</Chip>
                        <Chip>{v.origin === 'ai' ? 'AI' : 'manual / rules'}</Chip>
                        <span className="ml-auto flex gap-0.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 w-6 p-0"
                            aria-label={`Duplicate ${v.name}`}
                            onClick={() => void duplicateVariation(v)}
                          >
                            <IconCopy size={12} />
                          </Button>
                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0" aria-label={`Delete ${v.name}`} onClick={() => void removeVariation(v)}>
                            <IconTrash size={12} />
                          </Button>
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {profile ? (
            <Panel title="Measured profile" dense>
              <div className="flex flex-col gap-2 p-2.5">
                <div className="flex flex-wrap gap-1">
                  {profile.colors.palette.slice(0, 8).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="chip"
                      title={`Use ${c} as a colour value`}
                      onClick={() => setOpChanges((prev) => ({ ...prev, color: c }))}
                    >
                      <span
                        aria-hidden
                        className="mr-1 inline-block h-2.5 w-2.5 rounded-sm"
                        style={{ background: c, border: '1px solid var(--color-border-strong)' }}
                      />
                      <span className="mono">{c}</span>
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Chip>{profile.typography.families[0] || 'no family'}</Chip>
                  <Chip>sizes {profile.typography.sizes.slice(0, 5).join('/')}</Chip>
                  <Chip>gaps {profile.spacing.commonGaps.slice(0, 4).join('/')}</Chip>
                  <Chip>container {profile.layout.maxContainerWidth ?? 'none'}</Chip>
                </div>
                <p className="text-[10px] text-muted">Click a colour to load it into the operation editor.</p>
              </div>
            </Panel>
          ) : null}

          {sections.length ? (
            <Panel title={`Detected sections (${sections.length})`} dense>
              <ul className="flex flex-col divide-y" style={{ borderColor: 'var(--color-border)' }}>
                {sections.slice(0, 14).map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left"
                      aria-pressed={sectionId === s.id}
                      onClick={() => {
                        setSectionId(sectionId === s.id ? null : s.id);
                        setOpTarget(s.sectionType);
                      }}
                    >
                      <span className="mono truncate text-[10px]">{s.sectionType}</span>
                      <span
                        className="mono ml-auto shrink-0 text-[10px]"
                        style={{ color: s.confidence >= 0.8 ? 'var(--color-success)' : s.confidence >= 0.5 ? 'var(--color-warning)' : 'var(--color-error)' }}
                      >
                        {Math.round(s.confidence * 100)}%
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </aside>

        {/* ---------------------------------------------------------- lab */}
        <div className="flex min-w-0 flex-col gap-3">
          {!variation ? (
            <Panel>
              <EmptyState
                icon={<IconSliders size={26} />}
                title="Select or create a variation"
                body="A variation is an isolated copy of the captured page. Operations are schema-validated, recorded with an order pointer, and rendered into a preview image."
                action={
                  <div className="flex gap-1.5">
                    <Button variant="primary" onClick={() => setCreateOpen(true)}>
                      <IconPlus size={14} /> New variation
                    </Button>
                    <Button variant="secondary" onClick={() => void createVariation(true)} loading={busy === 'generate'}>
                      <IconSpark size={14} /> Propose directions
                    </Button>
                  </div>
                }
              />
            </Panel>
          ) : (
            <>
              <Panel
                title={
                  <span className="flex items-center gap-2 truncate">
                    {variation.name}
                    <span className="mono normal-case tracking-normal text-muted">
                      rev {variation.revision} · pointer {variation.undoPointer}
                    </span>
                  </span>
                }
                actions={
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRenameValue(variation.name);
                        setRenameOpen(true);
                      }}
                    >
                      Rename
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void history('undo')}
                      disabled={!canUndo || busy !== null}
                      title={!canUndo ? 'Nothing to undo yet' : 'Undo the last operation'}
                      aria-label="Undo"
                    >
                      <IconUndo size={13} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void history('redo')}
                      disabled={!canRedo || busy !== null}
                      title={!canRedo ? 'Nothing to redo' : 'Redo the operation you undid'}
                      aria-label="Redo"
                    >
                      <IconRedo size={13} />
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void renderPreview()} loading={busy === 'render'} disabled={busy !== null}>
                      <IconRefresh size={13} /> Render
                    </Button>
                  </>
                }
              >
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip>{variation.direction}</Chip>
                    <StatusPill status={variation.status} size="sm" />
                    <Chip>{variation.origin === 'ai' ? 'AI-proposed' : 'rule-based / manual'}</Chip>
                    <Chip>updated {timeAgo(variation.updatedAt)}</Chip>
                    <span className="mono ml-auto text-[10px] text-muted">
                      {appliedOps.length} applied · {undoneOps.length} undone
                    </span>
                  </div>
                  {variation.rationale ? <p className="text-xs text-2">{variation.rationale}</p> : null}
                  {variation.deviceAssessment ? <p className="mono text-[10px] text-muted">{variation.deviceAssessment}</p> : null}

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip
                      active={compareMode}
                      onClick={() => {
                        setCompareMode(true);
                        setZoomMode(false);
                      }}
                    >
                      <IconCompare size={11} /> Before / after
                    </Chip>
                    <Chip
                      active={zoomMode}
                      onClick={() => {
                        setZoomMode(true);
                        setCompareMode(false);
                      }}
                    >
                      <IconLayers size={11} /> Zoom preview
                    </Chip>
                    <a className="btn btn-ghost btn-sm" href={`/api/variations/${variation.id}/css`} target="_blank" rel="noreferrer">
                      <IconCode size={13} /> CSS
                    </a>
                    <Link href={`/projects/${projectId}/exports?variationId=${variation.id}`} className="btn btn-ghost btn-sm">
                      <IconSave size={13} /> Export
                    </Link>
                  </div>

                  {!baseline ? (
                    <InfoNote tone="warn">
                      No baseline capture exists for <span className="mono">{devicePreset}</span> on this page, so there is nothing to compare against. Scan
                      this device preset to produce one — Veyra will not fabricate a “before” image.
                    </InfoNote>
                  ) : null}

                  {zoomMode && preview ? (
                    <ScreenshotViewer
                      key={`${preview.id}-${devicePreset}`}
                      src={imageUrl(preview.id)}
                      alt={`Rendered preview of ${variation.name} at ${devicePreset}`}
                      sections={sections.map((s) => ({
                        id: s.id,
                        sectionType: s.sectionType,
                        selectorReference: s.selectorReference,
                        boundingBox: s.boundingBox,
                        confidence: s.confidence,
                      }))}
                      width={preview.width}
                      height={preview.height}
                      deviceScaleFactor={preview.deviceScaleFactor}
                    />
                  ) : preview && baseline && compareMode ? (
                    <CompareSlider
                      beforeSrc={imageUrl(baseline.id)}
                      afterSrc={imageUrl(preview.id)}
                      beforeLabel={`Before · ${baseline.devicePreset} (${baseline.width}×${baseline.height})`}
                      afterLabel={`After · ${variation.name} (${preview.width}×${preview.height})`}
                      aspectHint={
                        baseline.width === preview.width
                          ? `${preview.width}×${preview.height}`
                          : `dimensions differ: ${baseline.width}×${baseline.height} vs ${preview.width}×${preview.height}`
                      }
                    />
                  ) : (
                    <div className="rounded-md border p-3" style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg)' }}>
                      <p className="text-sm text-2">No preview rendered yet.</p>
                      <p className="mt-1 text-xs text-muted">
                        Apply an operation, or press Render. The preview is a real Chromium render of the captured HTML snapshot with generated CSS overrides
                        injected — style-level changes are faithful; scripts, auth-gated content and live data are not reproduced.
                      </p>
                      <Button
                        variant="primary"
                        size="sm"
                        className="mt-2"
                        onClick={() => void renderPreview()}
                        loading={busy === 'render'}
                        disabled={busy !== null}
                      >
                        <IconRefresh size={13} /> Render preview at {devicePreset}
                      </Button>
                    </div>
                  )}

                  {preview && baseline && preview.width !== baseline.width ? (
                    <p className="mono text-[10px] text-muted">
                      Note: preview and baseline widths differ ({preview.width} vs {baseline.width}), so the slider is aligned by width, not by pixel identity.
                    </p>
                  ) : null}
                </div>
              </Panel>

              {/* --------------------------------------------- operation editor */}
              <Panel title="Operation editor" dense>
                <div className="flex flex-col gap-3 p-2.5">
                  <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <Field label="Operation" htmlFor="op-type" hint="Only these validated operations can be applied — never arbitrary CSS or JS.">
                      <Select
                        id="op-type"
                        value={opType}
                        onChange={(e) => {
                          setOpType(e.target.value);
                          setOpChanges({});
                        }}
                      >
                        {STYLE_OPERATIONS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label="Target"
                      htmlFor="op-target"
                      hint={opTarget === 'custom' ? 'Any selector, e.g. .pricing-card h3' : 'Section type or shorthand'}
                    >
                      <Select id="op-target" value={opTarget} onChange={(e) => setOpTarget(e.target.value)}>
                        {TARGETS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                        {sectionTargets
                          .filter((t) => !TARGETS.includes(t))
                          .map((t) => (
                            <option key={t} value={t}>
                              {t} (detected)
                            </option>
                          ))}
                        <option value="custom">custom selector…</option>
                      </Select>
                    </Field>
                  </div>

                  {opTarget === 'custom' ? (
                    <Field label="Custom selector" htmlFor="op-target-custom" hint="Tags, classes, ids and attribute selectors only.">
                      <Input
                        id="op-target-custom"
                        className="mono"
                        value={opTargetCustom}
                        onChange={(e) => setOpTargetCustom(e.target.value)}
                        placeholder=".pricing-card h3"
                        maxLength={120}
                      />
                    </Field>
                  ) : null}

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {(CHANGE_SCHEMA[opType] || []).map((field) => (
                      <Field key={field.key} label={field.key} htmlFor={`op-${field.key}`} hint={field.hint}>
                        {field.kind === 'colour' ? (
                          <div className="flex items-center gap-2">
                            <label className="sr-only" htmlFor={`op-${field.key}-picker`}>
                              Pick {field.key}
                            </label>
                            <input
                              id={`op-${field.key}-picker`}
                              type="color"
                              className="h-8 w-10 shrink-0 cursor-pointer rounded border"
                              style={{ borderColor: 'var(--color-border)' }}
                              value={/^#[0-9a-fA-F]{6}$/.test(opChanges[field.key] || '') ? opChanges[field.key] : '#8FAE96'}
                              onChange={(e) => setOpChanges((prev) => ({ ...prev, [field.key]: e.target.value.toUpperCase() }))}
                            />
                            <Input
                              id={`op-${field.key}`}
                              className="mono flex-1"
                              value={opChanges[field.key] ?? ''}
                              onChange={(e) => setOpChanges((prev) => ({ ...prev, [field.key]: e.target.value }))}
                              placeholder="#8FAE96 or rgba(143,174,150,0.4)"
                            />
                          </div>
                        ) : field.kind === 'select' ? (
                          <Select
                            id={`op-${field.key}`}
                            value={opChanges[field.key] ?? ''}
                            onChange={(e) => setOpChanges((prev) => ({ ...prev, [field.key]: e.target.value }))}
                          >
                            <option value="">—</option>
                            {(field.options || []).map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <Input
                            id={`op-${field.key}`}
                            className="mono"
                            type={field.kind === 'number' ? 'number' : 'text'}
                            value={opChanges[field.key] ?? ''}
                            onChange={(e) => setOpChanges((prev) => ({ ...prev, [field.key]: e.target.value }))}
                            placeholder={field.hint || ''}
                          />
                        )}
                      </Field>
                    ))}
                  </div>

                  <Field label="Reason" htmlFor="op-reason" hint="Stored with the operation and included in exports and the agent handoff.">
                    <Input
                      id="op-reason"
                      value={opReason}
                      onChange={(e) => setOpReason(e.target.value)}
                      maxLength={300}
                      placeholder="Accepted finding: hero contrast below 4.5:1"
                    />
                  </Field>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!buildOperation()}
                      title={!buildOperation() ? 'Complete the operation fields above before adding it to the batch' : 'Add this operation to the batch'}
                      onClick={() => {
                        const op = buildOperation();
                        if (op) setBatch((b) => [...b, op]);
                      }}
                    >
                      <IconPlus size={13} /> Add to batch ({batch.length})
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void applyOperations()}
                      loading={busy === 'apply'}
                      disabled={busy !== null || (!batch.length && !buildOperation())}
                      title={!batch.length && !buildOperation() ? 'Add an operation to the batch, or complete the operation fields first' : undefined}
                    >
                      <IconCheck size={13} /> Apply {batch.length ? `${batch.length} operation(s)` : 'operation'} & render
                    </Button>
                    {batch.length ? (
                      <Button variant="ghost" size="sm" onClick={() => setBatch([])}>
                        Clear batch
                      </Button>
                    ) : null}
                    <span className="mono ml-auto text-[10px] text-muted">applies to {devicePreset}</span>
                  </div>

                  {batch.length ? (
                    <ul className="flex flex-col gap-1 rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                      {batch.map((b, i) => (
                        <li key={i} className="mono flex items-center gap-2 text-[10px]">
                          <span>
                            {i + 1}. {b.operation}
                          </span>
                          <span className="text-muted">{b.target}</span>
                          <span className="truncate text-muted">{JSON.stringify(b.changes)}</span>
                          <button
                            type="button"
                            className="ml-auto shrink-0 text-muted hover:text-veyra-error"
                            aria-label={`Remove batch item ${i + 1}`}
                            onClick={() => setBatch((prev) => prev.filter((_, idx) => idx !== i))}
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </Panel>
            </>
          )}
        </div>

        {/* ------------------------------------------------------- right rail */}
        <aside className="flex min-w-0 flex-col gap-3">
          <Tabs<Tab>
            ariaLabel="Redesign panels"
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'assistant', label: 'Assistant' },
              { id: 'history', label: 'History', count: operations.length },
              { id: 'css', label: 'CSS' },
              { id: 'findings', label: 'Findings', count: recommendations.length },
              { id: 'lab', label: 'Fidelity' },
            ]}
          />

          <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex min-w-0 flex-col gap-3">
            {tab === 'assistant' ? (
              <div className="min-h-[460px]">
                <AiChat
                  projectId={projectId}
                  pageId={pageId}
                  sectionId={sectionId}
                  devicePreset={devicePreset}
                  variationId={variationId}
                  onVariationCreated={(id) => {
                    setVariationId(id);
                    router.refresh();
                  }}
                  onPreviewRendered={() => router.refresh()}
                />
              </div>
            ) : null}

            {tab === 'history' ? (
              <Panel title="Operation history" dense>
                {operations.length === 0 ? (
                  <EmptyState
                    icon={<IconUndo size={22} />}
                    title="No operations recorded"
                    body="Applied operations are stored with their order so undo, redo and restore-to-revision are deterministic."
                  />
                ) : (
                  <div className="flex flex-col">
                    <div className="flex flex-wrap items-center gap-1.5 border-b px-2.5 py-2" style={{ borderColor: 'var(--color-border)' }}>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void history('undo')}
                        disabled={!canUndo || busy !== null}
                        title={!canUndo ? 'Nothing to undo yet' : 'Undo the last operation'}
                      >
                        <IconUndo size={12} /> Undo
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void history('redo')}
                        disabled={!canRedo || busy !== null}
                        title={!canRedo ? 'Nothing to redo' : 'Redo the operation you undid'}
                      >
                        <IconRedo size={12} /> Redo
                      </Button>
                      <span className="mono ml-auto text-[10px] text-muted">
                        pointer {variation?.undoPointer ?? 0}/{operations.length}
                      </span>
                    </div>
                    <ul className="max-h-[52vh] divide-y overflow-auto" style={{ borderColor: 'var(--color-border)' }}>
                      {[...operations]
                        .sort((a, b) => b.operationOrder - a.operationOrder)
                        .map((o) => {
                          const payload = o.operationPayload as unknown as {
                            operation?: string;
                            target?: string;
                            changes?: Record<string, unknown>;
                            reason?: string;
                          };
                          const isApplied = o.operationOrder <= (variation?.undoPointer ?? 0);
                          return (
                            <li key={o.id} className="flex flex-col gap-1 px-2.5 py-2" style={{ opacity: isApplied ? 1 : 0.5 }}>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="mono text-[10px]">#{o.operationOrder}</span>
                                <span className="mono text-[10px]">{payload.operation}</span>
                                <span className="mono text-[10px] text-muted">{payload.target}</span>
                                <span className="mono ml-auto text-[10px]" style={{ color: isApplied ? 'var(--color-success)' : 'var(--color-text-muted)' }}>
                                  {isApplied ? 'applied' : 'undone'}
                                </span>
                              </div>
                              <span className="mono truncate text-[10px] text-muted">{JSON.stringify(payload.changes)}</span>
                              {payload.reason ? <span className="text-[10px] text-2">{payload.reason}</span> : null}
                              <button
                                type="button"
                                className="mono w-fit text-[10px] underline"
                                style={{ color: 'var(--color-accent)' }}
                                disabled={busy !== null}
                                onClick={() => void history('restore', o.operationOrder)}
                              >
                                restore to here
                              </button>
                            </li>
                          );
                        })}
                    </ul>
                  </div>
                )}
              </Panel>
            ) : null}

            {tab === 'css' ? (
              <Panel
                title="Generated CSS overrides"
                dense
                actions={
                  variationId ? (
                    <a className="btn btn-ghost btn-sm" href={`/api/variations/${variationId}/css`} target="_blank" rel="noreferrer">
                      <IconDownload size={13} /> Raw
                    </a>
                  ) : null
                }
              >
                {cssText ? (
                  <pre className="max-h-[56vh] overflow-auto p-2.5 text-[10px]">{cssText}</pre>
                ) : (
                  <EmptyState
                    icon={<IconCode size={22} />}
                    title="No CSS yet"
                    body="Apply an operation to generate override CSS. This is exactly what the isolated preview injects into the captured snapshot."
                  />
                )}
              </Panel>
            ) : null}

            {tab === 'findings' ? (
              recommendations.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<IconSpark size={22} />}
                    title="No findings for this page"
                    body="Run an audit to generate measured findings, accept the ones you want, then turn them into variations."
                    action={
                      <Link href={`/projects/${projectId}/audit?pageId=${pageId ?? ''}`} className="btn btn-primary btn-sm">
                        Open audit
                      </Link>
                    }
                  />
                </Panel>
              ) : (
                <ul className="flex flex-col gap-2">
                  {recommendations.map((r) => (
                    <li key={r.id} className="panel flex flex-col gap-1.5 p-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <PriorityBadge priority={r.priority} />
                        <Chip>{r.category}</Chip>
                        <Chip>{r.status}</Chip>
                        <Chip>{r.confidenceBasis}</Chip>
                      </div>
                      <p className="text-xs">{r.description}</p>
                      {r.recommendation ? <p className="text-[11px] text-2">{r.recommendation}</p> : null}
                      <Button variant="ghost" size="sm" className="w-fit" disabled={busy !== null} onClick={() => void proposeFromFinding(r)}>
                        <IconPlus size={12} /> Create variation from this
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}

            {tab === 'lab' ? (
              <div className="flex flex-col gap-2.5">
                <Panel title="Fidelity statement" dense>
                  <ul className="flex flex-col gap-1.5 p-2.5 text-xs text-2">
                    <li className="flex items-start gap-1.5">
                      <IconLayers size={12} className="mt-0.5 shrink-0" /> Previews render the captured HTML snapshot in a real Chromium instance with generated
                      CSS overrides injected.
                    </li>
                    <li className="flex items-start gap-1.5">
                      <IconAlert size={12} className="mt-0.5 shrink-0" /> Scripts, auth-gated content, live data and third-party embeds are not reproduced — the
                      snapshot is static.
                    </li>
                    <li className="flex items-start gap-1.5">
                      <IconCheck size={12} className="mt-0.5 shrink-0" /> Style-level changes (colour, type, spacing, radii, shadows, layout, alignment,
                      container width) are faithful.
                    </li>
                    <li className="flex items-start gap-1.5">
                      <IconSliders size={12} className="mt-0.5 shrink-0" /> The original website is never modified; nothing is deployed by Veyra.
                    </li>
                    <li className="flex items-start gap-1.5">
                      <IconChat size={12} className="mt-0.5 shrink-0" />{' '}
                      {ai.configured
                        ? 'Model output is schema-validated before any operation is applied; rejected operations are reported.'
                        : 'No model is configured, so the assistant uses the deterministic local parser and says so.'}
                    </li>
                  </ul>
                </Panel>
                <Panel title="Rule-based proposals" dense>
                  <div className="flex flex-col gap-2 p-2.5">
                    <p className="text-xs text-2">
                      “Propose directions” derives variations from the measured profile (type scale, palette, spacing rhythm, container width) using documented
                      rules. They are labelled rule-based, never presented as AI-generated.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void createVariation(true)}
                      loading={busy === 'generate'}
                      disabled={busy !== null || !profile}
                    >
                      <IconSpark size={13} /> Generate directions {profile ? '' : '(needs a measured profile)'}
                    </Button>
                  </div>
                </Panel>
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      {/* ----------------------------------------------------------- dialogs */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New variation"
        width="max-w-xl"
        description="A variation is an isolated copy of the captured page. Operations are recorded, validated and rendered into a preview."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy !== null}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void createVariation(false)} loading={busy === 'create'} disabled={busy !== null}>
              <IconPlus size={14} /> Create variation
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5">
          <Field label="Name" htmlFor="v-name" required>
            <Input id="v-name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={120} placeholder="Editorial dark hero" autoFocus />
          </Field>
          <Field label="Direction" htmlFor="v-direction" hint="One line describing the intent; included in exports.">
            <Input
              id="v-direction"
              value={newDirection}
              onChange={(e) => setNewDirection(e.target.value)}
              maxLength={160}
              placeholder="Higher contrast, tighter type scale"
            />
          </Field>
          <Field label="Rationale" htmlFor="v-rationale" hint="Why this direction — links the variation back to accepted findings.">
            <Textarea id="v-rationale" rows={3} value={newRationale} onChange={(e) => setNewRationale(e.target.value)} maxLength={1200} />
          </Field>
          {accepted.length ? (
            <div className="flex flex-col gap-1.5">
              <span className="label">Accepted findings on this page</span>
              <div className="flex flex-wrap gap-1.5">
                {accepted.slice(0, 8).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="chip"
                    title={r.description}
                    onClick={() => setNewRationale((prev) => (prev ? `${prev}\n` : '') + `• ${r.category}: ${r.description}`)}
                  >
                    <PriorityBadge priority={r.priority} />
                    <span className="mono">{r.category}</span>
                  </button>
                ))}
              </div>
              <span className="text-[10px] text-muted">Click a finding to append it to the rationale.</span>
            </div>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Rename variation"
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenameOpen(false)} disabled={busy !== null}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void renameVariation()} loading={busy === 'rename'} disabled={busy !== null}>
              Save
            </Button>
          </>
        }
      >
        <Field label="Name" htmlFor="v-rename" required>
          <Input id="v-rename" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} maxLength={120} autoFocus />
        </Field>
      </Dialog>
      {dialog}
    </div>
  );
}
