'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Button,
  Chip,
  EmptyState,
  ErrorNote,
  Field,
  InfoNote,
  Panel,
  PriorityBadge,
  ProgressBar,
  Select,
  Stat,
  StatusPill,
  Tabs,
  timeAgo,
  useToast,
} from './ui';
import { RecommendationCard } from './RecommendationCard';
import { IconSpark, IconLayers, IconSliders, IconAlert, IconCheck, IconScan, IconDevice } from './icons';
import type { DevicePreset } from '@/lib/devices';
import type { Audit, DesignProfile, DesignVariation, DiscoveredPage, Recommendation, Scan, Screenshot } from '@/lib/types';

const SCOPES: { id: Audit['scope']; label: string; hint: string }[] = [
  { id: 'page', label: 'Whole page', hint: 'All measured signals for one captured page' },
  { id: 'typography', label: 'Typography', hint: 'Scale, families, weights, line heights' },
  { id: 'colour', label: 'Colour', hint: 'Palette, contrast and colour consistency' },
  { id: 'spacing', label: 'Spacing', hint: 'Rhythm, gaps and section padding' },
  { id: 'responsive', label: 'Responsive', hint: 'Overflow, breakpoints and layout stability' },
  { id: 'accessibility', label: 'Accessibility', hint: 'Alt text, labels, touch targets, heading order' },
  { id: 'device', label: 'One device', hint: 'Scoped to a single device preset' },
];
const CATEGORIES = ['typography', 'colour', 'spacing', 'layout', 'responsiveness', 'accessibility', 'navigation', 'components', 'assets'];
const PRIORITIES = ['critical', 'high', 'medium', 'low', 'informational'] as const;
const STATUSES = ['open', 'accepted', 'rejected', 'dismissed', 'revisited'] as const;

export function AuditWorkspace({
  projectId,
  projectName,
  devices,
  ai,
  scans,
  activeScanId,
  pages,
  selectedPageId,
  audits,
  recommendations,
  variations,
  screenshots,
  profiles,
}: {
  projectId: string;
  projectName: string;
  devices: DevicePreset[];
  ai: {
    configured: boolean;
    routing: Record<string, string | null>;
    providers: { id: string; name: string; circuitOpen: boolean; models: { id: string }[] }[];
  };
  scans: Scan[];
  activeScanId: string | null;
  pages: DiscoveredPage[];
  selectedPageId: string | null;
  audits: Audit[];
  recommendations: Recommendation[];
  variations: DesignVariation[];
  screenshots: Screenshot[];
  profiles: { pageId: string; profile: DesignProfile }[];
}) {
  const router = useRouter();
  const { push } = useToast();

  const [pageId, setPageId] = useState<string | null>(selectedPageId);
  const [scope, setScope] = useState<Audit['scope']>('page');
  const [category, setCategory] = useState<string>('');
  const [devicePreset, setDevicePreset] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'findings' | 'history' | 'evidence'>('findings');

  const [filterPage, setFilterPage] = useState<string>('');
  const [filterCategory, setFilterCategory] = useState<string>('');
  const [filterPriority, setFilterPriority] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('open');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Adjust to a newly selected page during render (React's documented
  // "reset state when a prop changes" pattern) rather than in an effect, so the
  // panel never paints one frame with the previous page's data.
  const [lastSelectedPageId, setLastSelectedPageId] = useState(selectedPageId);
  if (selectedPageId !== lastSelectedPageId) {
    setLastSelectedPageId(selectedPageId);
    if (selectedPageId) setPageId(selectedPageId);
  }

  const profile = profiles.find((p) => p.pageId === pageId)?.profile ?? null;
  const selectedPage = pages.find((p) => p.id === pageId) ?? null;
  const pageShots = screenshots.filter((s) => s.pageId === pageId && s.kind === 'capture');

  const visible = useMemo(
    () =>
      recommendations.filter(
        (r) =>
          (!filterPage || r.pageId === filterPage) &&
          (!filterCategory || r.category === filterCategory) &&
          (!filterPriority || r.priority === filterPriority) &&
          (!filterStatus || r.status === filterStatus),
      ),
    [recommendations, filterPage, filterCategory, filterPriority, filterStatus],
  );

  const counts = useMemo(
    () => ({
      byPriority: PRIORITIES.reduce<Record<string, number>>((acc, p) => {
        acc[p] = recommendations.filter((r) => r.priority === p).length;
        return acc;
      }, {}),
      byStatus: STATUSES.reduce<Record<string, number>>((acc, s) => {
        acc[s] = recommendations.filter((r) => r.status === s).length;
        return acc;
      }, {}),
      byCategory: recommendations.reduce<Record<string, number>>((acc, r) => {
        acc[r.category] = (acc[r.category] || 0) + 1;
        return acc;
      }, {}),
      measured: recommendations.filter((r) => r.confidenceBasis === 'measured').length,
      estimated: recommendations.filter((r) => r.confidenceBasis === 'estimated').length,
    }),
    [recommendations],
  );

  const runAudit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      if (!pageId) {
        setError('Select a captured page to audit.');
        return;
      }
      setBusy(true);
      try {
        const res = await fetch(`/api/projects/${projectId}/audits`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pageId, scope, category: category || undefined, devicePreset: devicePreset || undefined }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error || `Audit failed (HTTP ${res.status})`);
        push(`Audit complete — ${json.recommendations?.length ?? 0} finding(s)${json.aiEnhanced ? ' with AI narrative' : ' (deterministic)'}`, 'ok');
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Audit failed.');
      } finally {
        setBusy(false);
      }
    },
    [pageId, projectId, scope, category, devicePreset, push, router],
  );

  async function bulkSet(status: Recommendation['status']) {
    // Enabled with an empty list, so say why there is nothing to do instead of
    // returning silently.
    if (!visible.length) {
      setError('No recommendations match the current filters, so there is nothing to update.');
      return;
    }
    setBulkBusy(true);
    let ok = 0,
      failed = 0;
    for (const r of visible) {
      try {
        const res = await fetch(`/api/projects/${projectId}/recommendations/${r.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status }),
        });
        if (res.ok) ok++;
        else failed++;
      } catch {
        failed++;
      }
    }
    setBulkBusy(false);
    push(`${ok} finding(s) marked ${status}${failed ? ` · ${failed} failed` : ''}`, failed ? 'error' : 'ok');
    router.refresh();
  }

  const acceptedForRedesign = recommendations.filter((r) => r.status === 'accepted' && (!pageId || r.pageId === pageId));

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Audit</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Design audit</h1>
          <p className="max-w-2xl text-sm text-2">
            {projectName} · findings are derived from the measured design profile of a captured page. Every finding carries evidence, a confidence basis and an
            implementation hint.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={`/projects/${projectId}/redesign${pageId ? `?pageId=${pageId}` : ''}`} className="btn btn-secondary btn-sm">
            <IconSliders size={13} /> Redesign lab
          </Link>
          <Link href={`/projects/${projectId}/inspect${pageId ? `?pageId=${pageId}` : ''}`} className="btn btn-ghost btn-sm">
            Inspect
          </Link>
        </div>
      </header>

      {!ai.configured ? (
        <InfoNote tone="warn">
          <strong>No AI provider is configured.</strong> Audits still run: findings come from deterministic measurement of the captured profile (contrast
          ratios, type scale, spacing rhythm, overflow, alt text, touch targets). What is missing is the optional narrative summary and AI-proposed variations.
          Set <span className="mono">VEYRA_AI_PROVIDERS</span> or <span className="mono">OPENAI_COMPATIBLE_BASE_URL</span> to enable it — see
          AI-ORCHESTRATION.md.
        </InfoNote>
      ) : (
        <InfoNote tone="ok">
          AI narrative enabled. Routing: text → <span className="mono">{ai.routing.text ?? 'none'}</span>, structured →{' '}
          <span className="mono">{ai.routing.structured ?? 'none'}</span>, vision → <span className="mono">{ai.routing.vision ?? 'none'}</span>. Model output is
          still schema-validated and measured evidence is never replaced by generated claims.
        </InfoNote>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Findings" value={recommendations.length} hint={`${counts.measured} measured · ${counts.estimated} estimated`} />
        <Stat label="Critical" value={counts.byPriority.critical} tone={counts.byPriority.critical ? 'bad' : 'ok'} hint={`${counts.byPriority.high} high`} />
        <Stat
          label="Medium / low"
          value={counts.byPriority.medium + counts.byPriority.low}
          tone="warn"
          hint={`${counts.byPriority.informational} informational`}
        />
        <Stat label="Open" value={counts.byStatus.open} tone={counts.byStatus.open ? 'warn' : 'ok'} hint={`${counts.byStatus.accepted} accepted`} />
        <Stat label="Dismissed" value={counts.byStatus.dismissed + counts.byStatus.rejected} hint={`${counts.byStatus.revisited} revisited`} />
        <Stat label="Audits run" value={audits.length} hint={`${audits.filter((a) => a.aiEnhanced).length} AI-enhanced`} />
      </div>

      {error ? <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        {/* ------------------------------------------------ run-audit form */}
        <form onSubmit={runAudit} className="panel flex h-fit flex-col gap-3.5 p-4" noValidate>
          <h2 className="label">Run an audit</h2>

          <Field
            label="Page"
            htmlFor="audit-page"
            required
            hint={selectedPage ? `status ${selectedPage.status}${selectedPage.httpStatus ? ` · HTTP ${selectedPage.httpStatus}` : ''}` : undefined}
          >
            <Select id="audit-page" value={pageId ?? ''} onChange={(e) => setPageId(e.target.value || null)}>
              <option value="">Select a captured page…</option>
              {pages.map((p) => (
                <option key={p.id} value={p.id} disabled={p.status !== 'captured'}>
                  {p.title || p.url.replace(/^https?:\/\//, '').slice(0, 44)}
                  {p.status !== 'captured' ? ` (${p.status})` : ''}
                </option>
              ))}
            </Select>
          </Field>

          {selectedPage && selectedPage.status !== 'captured' ? (
            <InfoNote tone="warn">
              This page is <strong>{selectedPage.status}</strong>
              {selectedPage.errorCode ? ` (${selectedPage.errorCode})` : ''}, so no profile was measured and no findings can be produced for it. Choose a
              captured page.
            </InfoNote>
          ) : null}

          {pageId && !profile ? (
            <InfoNote tone="warn">
              No design profile is stored for this page. Profiles are measured during capture when section extraction is enabled — re-run the scan.
            </InfoNote>
          ) : null}

          <Field label="Scope" htmlFor="audit-scope" hint={SCOPES.find((s) => s.id === scope)?.hint}>
            <Select id="audit-scope" value={scope} onChange={(e) => setScope(e.target.value as Audit['scope'])}>
              {SCOPES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Category" htmlFor="audit-category" hint="Optional narrowing">
              <Select id="audit-category" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Device" htmlFor="audit-device" hint={scope === 'device' ? 'Required for device scope' : 'Optional'}>
              <Select id="audit-device" value={devicePreset} onChange={(e) => setDevicePreset(e.target.value)}>
                <option value="">All captured devices</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {profile ? (
            <div className="flex flex-col gap-1.5 rounded-md border p-2.5" style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg)' }}>
              <span className="label">Measured input</span>
              <div className="flex flex-wrap gap-1">
                <Chip>{profile.typography.families.length} families</Chip>
                <Chip>{profile.typography.sizes.length} sizes</Chip>
                <Chip>{profile.colors.palette.length} colours</Chip>
                <Chip>{profile.spacing.commonGaps.length} gaps</Chip>
                {profile.layout.hasHorizontalOverflow ? (
                  <Chip active>
                    <IconAlert size={10} /> overflow {profile.layout.overflowPx}px
                  </Chip>
                ) : (
                  <Chip>no overflow</Chip>
                )}
                <Chip>{profile.accessibility.imagesMissingAlt} img missing alt</Chip>
                <Chip>{profile.accessibility.smallTouchTargets} small targets</Chip>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5 mono text-[10px] text-muted">
            <IconDevice size={12} /> {pageShots.length} capture(s) for this page
            <IconLayers size={12} /> {scans.find((s) => s.id === activeScanId)?.progress.captured ?? 0} total
          </div>

          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy}>
            <IconSpark size={16} /> Run audit
          </Button>
          <p className="text-xs text-muted">
            Audits are deterministic measurements first. Where a finding is inferred rather than measured it is labelled <span className="mono">estimated</span>
            , and expected benefits are never presented as guaranteed outcomes.
          </p>
        </form>

        {/* --------------------------------------------------------- results */}
        <div className="flex min-w-0 flex-col gap-3">
          <Tabs<'findings' | 'history' | 'evidence'>
            ariaLabel="Audit results"
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'findings', label: 'Findings', count: visible.length },
              { id: 'history', label: 'Audit history', count: audits.length },
              { id: 'evidence', label: 'Evidence', count: profiles.length },
            ]}
          />

          {tab === 'findings' ? (
            <>
              <Panel dense>
                <div className="flex flex-wrap items-end gap-2 p-2.5">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="f-page" className="label">
                      Page
                    </label>
                    <Select id="f-page" className="w-auto max-w-[220px]" value={filterPage} onChange={(e) => setFilterPage(e.target.value)}>
                      <option value="">All pages</option>
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title || p.url.replace(/^https?:\/\//, '').slice(0, 40)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="f-cat" className="label">
                      Category
                    </label>
                    <Select id="f-cat" className="w-auto" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                      <option value="">All</option>
                      {Object.keys(counts.byCategory)
                        .sort()
                        .map((c) => (
                          <option key={c} value={c}>
                            {c} ({counts.byCategory[c]})
                          </option>
                        ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="f-pri" className="label">
                      Priority
                    </label>
                    <Select id="f-pri" className="w-auto" value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)}>
                      <option value="">All</option>
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p} ({counts.byPriority[p]})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="f-status" className="label">
                      Status
                    </label>
                    <Select id="f-status" className="w-auto" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                      <option value="">All</option>
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s} ({counts.byStatus[s]})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <span className="mono text-[10px] text-muted">{visible.length} shown</span>
                    <Button variant="ghost" size="sm" onClick={() => void bulkSet('accepted')} disabled={bulkBusy} loading={bulkBusy}>
                      <IconCheck size={13} /> Accept all shown
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void bulkSet('dismissed')} disabled={bulkBusy}>
                      Dismiss all shown
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 border-t px-2.5 py-2" style={{ borderColor: 'var(--color-border)' }}>
                  <span className="label">Priority mix</span>
                  {PRIORITIES.map((p) => (
                    <span key={p} className="flex items-center gap-1">
                      <PriorityBadge priority={p} />
                      <span className="mono text-[10px] text-muted">{counts.byPriority[p]}</span>
                    </span>
                  ))}
                  <span className="mono ml-auto text-[10px] text-muted">
                    {recommendations.length ? Math.round((counts.byStatus.accepted / recommendations.length) * 100) : 0}% accepted
                  </span>
                </div>
                <ProgressBar value={counts.byStatus.accepted} max={Math.max(1, recommendations.length)} label="Review progress" tone="success" />
              </Panel>

              {acceptedForRedesign.length ? (
                <InfoNote tone="ok">
                  {acceptedForRedesign.length} accepted finding(s){pageId ? ' for this page' : ''} can be turned into isolated redesign directions — the lab
                  proposes operations from the measured profile and renders a preview without touching the live site.
                  <Link href={`/projects/${projectId}/redesign${pageId ? `?pageId=${pageId}` : ''}`} className="mono ml-1 underline">
                    Open the redesign lab
                  </Link>
                </InfoNote>
              ) : null}

              {visible.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<IconSpark size={26} />}
                    title={recommendations.length === 0 ? 'No findings yet' : 'No findings match those filters'}
                    body={
                      recommendations.length === 0
                        ? 'Run an audit on a captured page. Findings are generated from measured profile values, with confidence and evidence attached.'
                        : 'Widen the filters to see more findings.'
                    }
                    action={
                      recommendations.length === 0 ? undefined : (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setFilterPage('');
                            setFilterCategory('');
                            setFilterPriority('');
                            setFilterStatus('');
                          }}
                        >
                          Clear filters
                        </Button>
                      )
                    }
                  />
                </Panel>
              ) : (
                <ul className="flex flex-col gap-2">
                  {visible.map((r) => (
                    <li key={r.id}>
                      <RecommendationCard rec={r} projectId={projectId} onChange={() => router.refresh()} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}

          {tab === 'history' ? (
            audits.length === 0 ? (
              <Panel>
                <EmptyState
                  icon={<IconScan size={24} />}
                  title="No audits recorded"
                  body="Each audit run is stored with its scope, status and whether AI narrative was used."
                />
              </Panel>
            ) : (
              <ul className="flex flex-col gap-2">
                {audits.map((a) => {
                  const recs = recommendations.filter((r) => r.auditId === a.id);
                  const page = pages.find((p) => p.id === a.pageId);
                  return (
                    <li key={a.id} className="panel flex flex-col gap-2 p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Chip>{a.scope}</Chip>
                        <Chip>{a.category}</Chip>
                        <StatusPill status={a.status} size="sm" />
                        {a.aiEnhanced ? <Chip active>AI narrative · {a.aiModel}</Chip> : <Chip>deterministic only</Chip>}
                        {a.devicePreset ? <Chip>{a.devicePreset}</Chip> : null}
                        <span className="mono ml-auto text-[10px] text-muted">{timeAgo(a.createdAt)}</span>
                      </div>
                      <span className="mono truncate text-xs text-muted">{page?.url || a.pageId || 'project scope'}</span>
                      {a.summary ? (
                        <p className="whitespace-pre-wrap text-xs text-2">{a.summary}</p>
                      ) : (
                        <p className="text-xs text-muted">No narrative summary was produced.</p>
                      )}
                      <div className="flex flex-wrap gap-1">
                        {recs.length ? (
                          recs.slice(0, 8).map((r) => (
                            <span key={r.id} className="chip">
                              <PriorityBadge priority={r.priority} />
                              <span className="mono">{r.category}</span>
                            </span>
                          ))
                        ) : (
                          <span className="mono text-[10px] text-muted">0 findings</span>
                        )}
                        <span className="mono ml-auto text-[10px] text-muted">{recs.length} finding(s)</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          ) : null}

          {tab === 'evidence' ? (
            profiles.length === 0 ? (
              <Panel>
                <EmptyState
                  icon={<IconLayers size={24} />}
                  title="No measured profiles"
                  body="Profiles are produced during capture. Without one there is no evidence to audit."
                />
              </Panel>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {profiles.map(({ pageId: pid, profile: p }) => {
                  const page = pages.find((x) => x.id === pid);
                  const shots = screenshots.filter((s) => s.pageId === pid && s.kind === 'capture');
                  return (
                    <li key={pid} className="panel flex flex-col gap-2 p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mono truncate text-xs">{page?.url || pid}</span>
                        <Chip>{shots.length} capture(s)</Chip>
                        <Chip>{recommendations.filter((r) => r.pageId === pid).length} finding(s)</Chip>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="ml-auto"
                          onClick={() => {
                            setPageId(pid);
                            setTab('findings');
                            setFilterPage(pid);
                          }}
                        >
                          Audit this page
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {p.colors.palette.slice(0, 10).map((c) => (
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
                      <div className="flex flex-wrap gap-1">
                        <Chip>{p.typography.families.length} families</Chip>
                        <Chip>{p.typography.sizes.length} sizes</Chip>
                        <Chip>{p.typography.weights.length} weights</Chip>
                        <Chip>max container {p.layout.maxContainerWidth ?? 'none'}</Chip>
                        {p.layout.hasHorizontalOverflow ? (
                          <Chip active>
                            <IconAlert size={10} /> overflow {p.layout.overflowPx}px
                          </Chip>
                        ) : (
                          <Chip>no overflow</Chip>
                        )}
                        <Chip>
                          alt missing {p.accessibility.imagesMissingAlt}/{p.accessibility.imagesTotal}
                        </Chip>
                        <Chip>
                          labels missing {p.accessibility.inputsMissingLabel}/{p.accessibility.inputsTotal}
                        </Chip>
                        <Chip>small targets {p.accessibility.smallTouchTargets}</Chip>
                      </div>
                      <details className="rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                        <summary className="label cursor-pointer">Raw profile JSON</summary>
                        <pre className="mt-1.5 max-h-56 overflow-auto text-[10px]">{JSON.stringify(p, null, 2)}</pre>
                      </details>
                    </li>
                  );
                })}
              </ul>
            )
          ) : null}

          {variations.length ? (
            <Panel title={`Variations linked to this project (${variations.length})`} dense>
              <ul className="flex flex-col divide-y" style={{ borderColor: 'var(--color-border)' }}>
                {variations.slice(0, 8).map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center gap-1.5 px-2.5 py-2">
                    <Link href={`/projects/${projectId}/redesign?variationId=${v.id}`} className="mono truncate text-xs hover:underline">
                      {v.name}
                    </Link>
                    <Chip>{v.direction}</Chip>
                    <StatusPill status={v.status} size="sm" />
                    <Chip>revision {v.revision}</Chip>
                    <span className="mono ml-auto text-[10px] text-muted">{v.origin === 'ai' ? 'AI-proposed' : 'rule-based / manual'}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  );
}
