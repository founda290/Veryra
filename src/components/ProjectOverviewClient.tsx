'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Button,
  Chip,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Panel,
  PriorityBadge,
  ProgressBar,
  Stat,
  StatusPill,
  Tabs,
  Textarea,
  formatBytes,
  timeAgo,
  useConfirm,
  useToast,
} from './ui';
import { IconScan, IconImage, IconSpark, IconSliders, IconExport, IconLayers, IconTrash, IconFolder } from './icons';

interface Props {
  project: { id: string; name: string; description: string; createdAt: string; updatedAt: string };
  scans: {
    id: string;
    sourceUrl: string;
    status: string;
    progress: { discovered: number; captured: number; failed: number; blocked: number; skipped: number; total: number; queued: number };
    limitReached: boolean;
    errorSummary: string | null;
    notes: string[];
    createdAt: string;
    completedAt: string | null;
    startedAt: string | null;
    config: { mode: string; maxPages: number; maxDepth: number; devices: string[]; engines: string[]; readiness: string; delayMs: number };
  }[];
  pages: {
    id: string;
    url: string;
    status: string;
    depth: number;
    discoverySource: string;
    title: string | null;
    httpStatus: number | null;
    errorCode: string | null;
  }[];
  captures: {
    id: string;
    pageId: string;
    devicePreset: string;
    browserEngine: string;
    width: number;
    height: number;
    url: string;
    thumbUrl: string;
    saved: boolean;
    temporary: boolean;
    expiresAt: string | null;
    name: string | null;
    title: string | null;
  }[];
  sections: { id: string; pageId: string; name: string | null; url: string; width: number; height: number }[];
  recommendations: {
    id: string;
    pageId: string;
    category: string;
    priority: 'critical' | 'high' | 'medium' | 'low' | 'informational';
    description: string;
    status: string;
    confidence: number;
    confidenceBasis: string;
  }[];
  audits: {
    id: string;
    pageId: string | null;
    scope: string;
    category: string;
    status: string;
    summary: string | null;
    aiEnhanced: boolean;
    aiModel: string | null;
    createdAt: string;
  }[];
  variations: {
    id: string;
    pageId: string;
    name: string;
    direction: string;
    status: string;
    revision: number;
    origin: string;
    previewScreenshotId: string | null;
    updatedAt: string;
  }[];
  exportsList: {
    id: string;
    exportType: string;
    status: string;
    fileName: string | null;
    bytes: number | null;
    createdAt: string;
    expiresAt: string;
    error: string | null;
  }[];
  assets: { id: string; assetType: string; metadata: Record<string, unknown>; createdAt: string }[];
}

type Tab = 'scans' | 'pages' | 'captures' | 'findings' | 'variations' | 'exports';

export function ProjectOverviewClient(props: Props) {
  const router = useRouter();
  const { push } = useToast();
  const { confirm, dialog } = useConfirm();
  const [tab, setTab] = useState<Tab>('scans');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(props.project.name);
  const [description, setDescription] = useState(props.project.description);
  const [busy, setBusy] = useState(false);

  const latest = props.scans[0] ?? null;
  const totals = useMemo(
    () => ({
      scans: props.scans.length,
      captured: props.scans.reduce((s, x) => s + x.progress.captured, 0),
      failed: props.scans.reduce((s, x) => s + x.progress.failed, 0),
      blocked: props.scans.reduce((s, x) => s + x.progress.blocked, 0),
      open: props.recommendations.filter((r) => r.status === 'open').length,
      accepted: props.recommendations.filter((r) => r.status === 'accepted').length,
    }),
    [props.scans, props.recommendations],
  );

  async function saveDetails() {
    // Guard added together with enabling the Save button: an empty name used to
    // be unreachable (the control was disabled), and would otherwise be sent to
    // the API as a blank string.
    if (!name.trim()) {
      push('A project name is required.', 'error');
      document.getElementById('edit-name')?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${props.project.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      push('Project updated', 'ok');
      setEditing(false);
      router.refresh();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Update failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deleteProject() {
    const ok = await confirm(
      `Delete "${props.project.name}"?`,
      `${totals.scans} scan(s), ${props.captures.length} capture(s), ${props.variations.length} variation(s), ${props.exportsList.length} export(s) and ${props.assets.length} saved asset(s) will be removed with their stored objects.`,
    );
    if (!ok) return;
    try {
      const res = await fetch(`/api/projects/${props.project.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      push('Project deleted', 'ok');
      router.push('/projects');
      router.refresh();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Delete failed', 'error');
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="label">Project</span>
          <h1 className="truncate text-[length:var(--text-2xl)] tracking-[-0.02em]">{props.project.name}</h1>
          <p className="max-w-2xl text-sm text-2">{props.project.description || 'No description yet.'}</p>
          <span className="mono text-[10px] text-muted">
            created {timeAgo(props.project.createdAt)} · updated {timeAgo(props.project.updatedAt)} · id {props.project.id.slice(0, 8)}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Link href={`/projects/${props.project.id}/scan`} className="btn btn-primary btn-sm">
            <IconScan size={14} /> New scan
          </Link>
          <Link href={`/projects/${props.project.id}/inspect`} className="btn btn-secondary btn-sm">
            <IconImage size={14} /> Inspect
          </Link>
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <IconFolder size={14} /> Edit
          </Button>
          <Button variant="danger" size="sm" onClick={() => void deleteProject()}>
            <IconTrash size={14} /> Delete
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Scans" value={totals.scans} hint={latest ? `latest ${latest.status}` : 'none yet'} />
        <Stat label="Pages" value={latest?.progress.discovered ?? 0} hint={`${latest?.progress.blocked ?? 0} blocked`} />
        <Stat label="Captures" value={totals.captured} tone="ok" hint={`${totals.failed} failed`} />
        <Stat
          label="Findings"
          value={props.recommendations.length}
          tone={totals.open ? 'warn' : 'ok'}
          hint={`${totals.open} open · ${totals.accepted} accepted`}
        />
        <Stat label="Variations" value={props.variations.length} hint={`${props.variations.filter((v) => v.status === 'rendered').length} rendered`} />
        <Stat label="Saved assets" value={props.assets.length} hint={`${props.exportsList.length} export(s)`} />
      </div>

      {latest && ['queued', 'discovering', 'capturing', 'analysing'].includes(latest.status) ? (
        <Panel title="Live scan progress">
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono truncate text-xs">{latest.sourceUrl}</span>
              <StatusPill status={latest.status} size="sm" />
              <span className="mono ml-auto text-[10px] text-muted">scan {latest.id.slice(0, 8)}</span>
            </div>
            <ProgressBar value={latest.progress.captured + latest.progress.failed} max={Math.max(1, latest.progress.total)} label="Capture tasks" />
            <div className="flex flex-wrap gap-1.5 mono text-[10px] text-muted">
              <span>discovered {latest.progress.discovered}</span>
              <span>queued {latest.progress.queued}</span>
              <span style={{ color: 'var(--color-success)' }}>captured {latest.progress.captured}</span>
              <span style={{ color: 'var(--color-error)' }}>failed {latest.progress.failed}</span>
              <span style={{ color: 'var(--color-warning)' }}>blocked {latest.progress.blocked}</span>
              <span>skipped {latest.progress.skipped}</span>
              <span>total {latest.progress.total}</span>
            </div>
            <Link href={`/projects/${props.project.id}/scan?scanId=${latest.id}`} className="btn btn-secondary btn-sm w-fit">
              Open scan detail
            </Link>
          </div>
        </Panel>
      ) : null}

      <Tabs<Tab>
        ariaLabel="Project sections"
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'scans', label: 'Scans', count: props.scans.length },
          { id: 'pages', label: 'Pages', count: props.pages.length },
          { id: 'captures', label: 'Captures', count: props.captures.length },
          { id: 'findings', label: 'Findings', count: props.recommendations.length },
          { id: 'variations', label: 'Variations', count: props.variations.length },
          { id: 'exports', label: 'Exports', count: props.exportsList.length },
        ]}
      />

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex flex-col gap-3">
        {tab === 'scans' ? (
          props.scans.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconScan size={26} />}
                title="No scans yet"
                body="Start a scan to discover pages and capture them across device presets."
                action={
                  <Link href={`/projects/${props.project.id}/scan`} className="btn btn-primary">
                    <IconScan size={15} /> Start a scan
                  </Link>
                }
              />
            </Panel>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {props.scans.map((s) => (
                <li key={s.id} className="panel flex flex-col gap-2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono truncate text-xs">{s.sourceUrl}</span>
                    <StatusPill status={s.status} size="sm" />
                    {s.limitReached ? (
                      <span className="chip" style={{ borderColor: 'var(--color-warning)', color: 'var(--color-warning)' }}>
                        partial — limit reached
                      </span>
                    ) : null}
                    <Link
                      href={`/projects/${props.project.id}/scan?scanId=${s.id}`}
                      className="mono ml-auto shrink-0 text-xs"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      open
                    </Link>
                  </div>
                  <ProgressBar
                    value={s.progress.captured + s.progress.failed}
                    max={Math.max(1, s.progress.total)}
                    label={`${s.progress.captured}/${s.progress.total} capture tasks`}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Chip>mode {s.config.mode}</Chip>
                    <Chip>
                      max {s.config.maxPages} pages · depth {s.config.maxDepth}
                    </Chip>
                    <Chip>{s.config.devices.length} device(s)</Chip>
                    <Chip>{s.config.engines.join(', ')}</Chip>
                    <Chip>readiness {s.config.readiness}</Chip>
                    <Chip>+{s.config.delayMs}ms delay</Chip>
                    <Chip>{timeAgo(s.completedAt || s.createdAt)}</Chip>
                  </div>
                  {s.errorSummary ? <ErrorNote>{s.errorSummary}</ErrorNote> : null}
                  {s.notes.length ? (
                    <ul className="flex flex-col gap-1 border-t pt-2" style={{ borderColor: 'var(--color-border)' }}>
                      {s.notes.map((n, i) => (
                        <li key={i} className="mono text-[10px] text-muted">
                          › {n}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        ) : null}

        {tab === 'pages' ? (
          props.pages.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconLayers size={26} />}
                title="No discovered pages"
                body="Pages appear after a scan discovers them from the sitemap, robots.txt and internal links."
              />
            </Panel>
          ) : (
            <Panel dense>
              <div className="max-h-[60vh] overflow-auto">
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
                    {props.pages.map((p) => (
                      <tr key={p.id}>
                        <td className="max-w-[42ch]">
                          <Link
                            href={`/projects/${props.project.id}/inspect?pageId=${p.id}`}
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

        {tab === 'captures' ? (
          props.captures.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconImage size={26} />}
                title="No captures yet"
                body="Captures are produced by a real browser render at each selected device preset."
              />
            </Panel>
          ) : (
            <>
              <p className="text-xs text-muted">
                {props.captures.filter((c) => c.temporary).length} of {props.captures.length} captures are temporary and will be purged after their TTL unless
                saved.
              </p>
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
                {props.captures.slice(0, 40).map((c) => (
                  <li key={c.id} className="panel overflow-hidden">
                    <Link href={`/projects/${props.project.id}/inspect?screenshotId=${c.id}`}>
                      <img
                        src={c.thumbUrl}
                        alt={`Capture of ${c.devicePreset}`}
                        loading="lazy"
                        className="block aspect-video w-full object-cover object-top"
                        style={{ background: 'var(--color-bg)' }}
                      />
                    </Link>
                    <div className="flex flex-col gap-1 px-2 py-1.5">
                      <span className="mono truncate text-[10px]">{c.devicePreset}</span>
                      <span className="mono flex items-center gap-1 truncate text-[10px] text-muted">
                        {c.width}×{c.height} · {c.browserEngine}
                        {c.saved ? <span style={{ color: 'var(--color-success)' }}>· saved</span> : <span>· temp</span>}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )
        ) : null}

        {tab === 'findings' ? (
          props.recommendations.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconSpark size={26} />}
                title="No findings yet"
                body="Audits run automatically after capture, or on demand from the audit view."
                action={
                  <Link href={`/projects/${props.project.id}/audit`} className="btn btn-primary">
                    <IconSpark size={15} /> Open audit
                  </Link>
                }
              />
            </Panel>
          ) : (
            <ul className="flex flex-col gap-2">
              {props.recommendations.slice(0, 60).map((r) => (
                <li key={r.id} className="panel flex flex-col gap-1.5 p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PriorityBadge priority={r.priority} />
                    <Chip>{r.category}</Chip>
                    <Chip>{r.confidenceBasis}</Chip>
                    <span className="mono ml-auto text-[10px] text-muted">{r.status}</span>
                  </div>
                  <p className="text-sm">{r.description}</p>
                </li>
              ))}
            </ul>
          )
        ) : null}

        {tab === 'variations' ? (
          props.variations.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconSliders size={26} />}
                title="No variations yet"
                body="Create a variation to redesign a captured page in isolation, or generate rule-based alternatives from the measured profile."
                action={
                  <Link href={`/projects/${props.project.id}/redesign`} className="btn btn-primary">
                    <IconSliders size={15} /> Open redesign lab
                  </Link>
                }
              />
            </Panel>
          ) : (
            <ul className="grid gap-2.5 lg:grid-cols-2">
              {props.variations.map((v) => (
                <li key={v.id} className="panel flex flex-col gap-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/projects/${props.project.id}/redesign?variationId=${v.id}`} className="flex min-w-0 flex-col">
                      <span className="truncate text-md">{v.name}</span>
                      <span className="mono truncate text-[10px] text-muted">{v.direction}</span>
                    </Link>
                    <StatusPill status={v.status} size="sm" />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Chip>revision {v.revision}</Chip>
                    <Chip>{v.origin === 'ai' ? 'AI-proposed' : 'rule-based / manual'}</Chip>
                    <Chip>{timeAgo(v.updatedAt)}</Chip>
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : null}

        {tab === 'exports' ? (
          props.exportsList.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<IconExport size={26} />}
                title="No exports yet"
                body="Generate Markdown, JSON tokens, CSS variables, PDF, images or a ZIP handoff package."
                action={
                  <Link href={`/projects/${props.project.id}/exports`} className="btn btn-primary">
                    <IconExport size={15} /> Open export studio
                  </Link>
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
                      <th>Created</th>
                      <th>Expires</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {props.exportsList.map((e) => (
                      <tr key={e.id}>
                        <td className="mono text-xs">{e.exportType}</td>
                        <td>
                          <StatusPill status={e.status} size="sm" />
                        </td>
                        <td className="mono max-w-[28ch] truncate text-xs">{e.fileName ?? (e.error ? 'failed' : '—')}</td>
                        <td className="mono text-xs">{formatBytes(e.bytes)}</td>
                        <td className="mono text-xs">{timeAgo(e.createdAt)}</td>
                        <td className="mono text-xs">{timeAgo(e.expiresAt)}</td>
                        <td>
                          {e.status === 'ready' ? (
                            <a className="btn btn-secondary btn-sm" href={`/api/exports/${e.id}/download`}>
                              Download
                            </a>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )
        ) : null}
      </div>

      {props.audits.length ? (
        <Panel title={`Audit history (${props.audits.length})`}>
          <ul className="flex flex-col gap-2">
            {props.audits.slice(0, 8).map((a) => (
              <li key={a.id} className="flex flex-col gap-1 rounded-md border p-2.5" style={{ borderColor: 'var(--color-border)' }}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip>{a.scope}</Chip>
                  <Chip>{a.category}</Chip>
                  <StatusPill status={a.status} size="sm" />
                  {a.aiEnhanced ? <Chip active>AI narrative · {a.aiModel}</Chip> : <Chip>deterministic only</Chip>}
                  <span className="mono ml-auto text-[10px] text-muted">{timeAgo(a.createdAt)}</span>
                </div>
                {a.summary ? <p className="whitespace-pre-wrap text-xs text-2">{a.summary}</p> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        title="Edit project"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void saveDetails()} loading={busy} disabled={busy}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5">
          <Field label="Name" htmlFor="edit-name" required>
            <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Description" htmlFor="edit-desc" hint="Used in exports and passed to the assistant as project context.">
            <Textarea id="edit-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} />
          </Field>
        </div>
      </Dialog>
      {dialog}
    </div>
  );
}
