'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Dialog, EmptyState, ErrorNote, Field, Input, Panel, Select, Chip, StatusPill, Textarea, useConfirm, useToast, timeAgo } from './ui';
import { IconFolder, IconPlus, IconScan, IconSearch, IconTrash, IconSpark, IconSliders, IconImage } from './icons';
import { DEVICE_PRESETS, DEFAULT_SCAN_CONFIG } from '@/lib/devices';

interface Item {
  project: { id: string; name: string; description: string; createdAt: string; updatedAt: string };
  latestScan: {
    id: string;
    status: string;
    sourceUrl: string;
    progress: { discovered: number; captured: number; failed: number; blocked: number; total: number };
    limitReached: boolean;
    completedAt: string | null;
    createdAt: string;
  } | null;
  stats: { scans: number; captured: number; failed: number; openFindings: number; acceptedFindings: number; variations: number; assets: number };
}

export function ProjectsClient({ items, autoOpenNew }: { items: Item[]; autoOpenNew?: boolean }) {
  const router = useRouter();
  const { push } = useToast();
  const { confirm, dialog } = useConfirm();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'updated' | 'name' | 'scans'>('updated');
  const [creating, setCreating] = useState(Boolean(autoOpenNew));
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<'site' | 'single' | 'selected'>('site');
  const [maxPages, setMaxPages] = useState(DEFAULT_SCAN_CONFIG.maxPages);
  const [devices, setDevices] = useState<string[]>(DEFAULT_SCAN_CONFIG.devices);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter(
          (i) =>
            i.project.name.toLowerCase().includes(q) ||
            i.project.description.toLowerCase().includes(q) ||
            (i.latestScan?.sourceUrl || '').toLowerCase().includes(q),
        )
      : items;
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.project.name.localeCompare(b.project.name);
      if (sort === 'scans') return b.stats.scans - a.stats.scans;
      return b.project.updatedAt.localeCompare(a.project.updatedAt);
    });
  }, [items, query, sort]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('A project name is required.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          url: url.trim() || undefined,
          config: { mode, maxPages, devices, engines: ['chromium'] },
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      if (json?.scan?.error) push(`Project created; scan not queued: ${json.scan.error}`, 'error');
      else push(url.trim() ? 'Project created and scan queued' : 'Project created', 'ok');
      setCreating(false);
      router.push(url.trim() ? `/projects/${json.project.id}/scan?scanId=${json.scan?.id ?? ''}` : `/projects/${json.project.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the project.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: Item) {
    const ok = await confirm(
      `Delete "${item.project.name}"?`,
      `${item.stats.scans} scan(s), ${item.stats.captured} capture task result(s), ${item.stats.variations} variation(s) and ${item.stats.assets} saved asset(s) will be removed with their stored objects.`,
    );
    if (!ok) return;
    try {
      const res = await fetch(`/api/projects/${item.project.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      push(`Project deleted (${json.removedObjects ?? 0} object(s) removed)`, 'ok');
      router.refresh();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Delete failed', 'error');
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Projects</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Your workspaces</h1>
          <p className="text-sm text-2">Each project holds scans, captures, audits, variations and exports. Access is scoped to you at the database layer.</p>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)}>
          <IconPlus size={15} /> New project
        </Button>
      </header>

      <Panel dense>
        <div className="flex flex-wrap items-center gap-2 p-2.5">
          <div className="relative min-w-[200px] flex-1">
            <IconSearch size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <label htmlFor="project-search" className="sr-only">
              Search projects
            </label>
            <Input
              id="project-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, description or scanned URL"
              className="pl-8"
            />
          </div>
          <label htmlFor="project-sort" className="sr-only">
            Sort projects
          </label>
          <Select id="project-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-auto">
            <option value="updated">Recently updated</option>
            <option value="name">Name</option>
            <option value="scans">Scan count</option>
          </Select>
          <span className="mono text-xs text-muted">
            {filtered.length} of {items.length}
          </span>
        </div>
      </Panel>

      {filtered.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<IconFolder size={28} />}
            title={items.length === 0 ? 'No projects yet' : 'No projects match that search'}
            body={
              items.length === 0
                ? 'Create a project and paste a public URL. Veyra discovers pages, captures them across device presets in a real browser and measures the design.'
                : 'Try a different name, description or URL fragment.'
            }
            action={
              items.length === 0 ? (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <IconPlus size={15} /> Create a project
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              )
            }
          />
        </Panel>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {filtered.map((item) => (
            <li key={item.project.id} className="panel flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/projects/${item.project.id}`} className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-lg">{item.project.name}</span>
                  <span className="mono truncate text-xs text-muted">{item.project.description || 'No description'}</span>
                </Link>
                <Button variant="ghost" size="sm" className="h-7 w-7 shrink-0 p-0" aria-label={`Delete ${item.project.name}`} onClick={() => void remove(item)}>
                  <IconTrash size={14} />
                </Button>
              </div>

              {item.latestScan ? (
                <div className="flex flex-col gap-1.5 rounded-md border p-2.5" style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="mono truncate text-xs">{item.latestScan.sourceUrl}</span>
                    <StatusPill status={item.latestScan.status} size="sm" />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mono text-[10px] text-muted">
                    <span>
                      {item.latestScan.progress.captured}/{item.latestScan.progress.total} captures
                    </span>
                    <span>{item.latestScan.progress.discovered} pages</span>
                    {item.latestScan.progress.failed ? <span style={{ color: 'var(--color-error)' }}>{item.latestScan.progress.failed} failed</span> : null}
                    {item.latestScan.progress.blocked ? (
                      <span style={{ color: 'var(--color-warning)' }}>{item.latestScan.progress.blocked} blocked</span>
                    ) : null}
                    {item.latestScan.limitReached ? <span style={{ color: 'var(--color-warning)' }}>partial</span> : null}
                    <span className="ml-auto">{timeAgo(item.latestScan.completedAt || item.latestScan.createdAt)}</span>
                  </div>
                </div>
              ) : (
                <p
                  className="mono rounded-md border px-2.5 py-2 text-[10px] text-muted"
                  style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg)' }}
                >
                  No scans yet
                </p>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                <Chip title="Scans run in this project">
                  <IconScan size={11} /> {item.stats.scans}
                </Chip>
                <Chip title="Successful capture tasks">
                  <IconImage size={11} /> {item.stats.captured}
                </Chip>
                <Chip title="Open measured findings">
                  <IconSpark size={11} /> {item.stats.openFindings}
                </Chip>
                <Chip title="Accepted findings">{item.stats.acceptedFindings} accepted</Chip>
                <Chip title="Design variations">
                  <IconSliders size={11} /> {item.stats.variations}
                </Chip>
              </div>

              <div className="mt-auto flex flex-wrap gap-1.5 border-t pt-3" style={{ borderColor: 'var(--color-border)' }}>
                <Link href={`/projects/${item.project.id}/scan`} className="btn btn-primary btn-sm">
                  <IconScan size={13} /> Scan
                </Link>
                <Link href={`/projects/${item.project.id}/inspect`} className="btn btn-secondary btn-sm">
                  <IconImage size={13} /> Inspect
                </Link>
                <Link href={`/projects/${item.project.id}/audit`} className="btn btn-secondary btn-sm">
                  <IconSpark size={13} /> Audit
                </Link>
                <Link href={`/projects/${item.project.id}/redesign`} className="btn btn-secondary btn-sm">
                  <IconSliders size={13} /> Redesign
                </Link>
                <Link href={`/projects/${item.project.id}/exports`} className="btn btn-ghost btn-sm">
                  Exports
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New project"
        width="max-w-2xl"
        description="Optionally queue the first scan immediately."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)} disabled={busy}>
              Cancel
            </Button>
            {/* Enabled even when the name is empty: create() reports the reason inline.
            A disabled control cannot explain itself. */}
            <Button variant="primary" onClick={create} loading={busy} disabled={busy}>
              <IconPlus size={15} /> Create project
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-3.5" onSubmit={create} noValidate>
          <Field label="Project name" htmlFor="np-name" required>
            <Input id="np-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Marketing site redesign" maxLength={120} autoFocus />
          </Field>
          <Field label="Description" htmlFor="np-desc" hint="Used in exports and passed to the assistant as project context.">
            <Textarea id="np-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} />
          </Field>
          <Field label="Website URL" htmlFor="np-url" hint="Leave empty to create the project without scanning.">
            <Input id="np-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Scan mode" htmlFor="np-mode">
              <Select id="np-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="site">Entire site</option>
                <option value="single">Single page</option>
                <option value="selected">Selected URLs</option>
              </Select>
            </Field>
            <Field label="Max pages" htmlFor="np-pages">
              <Input id="np-pages" type="number" min={1} max={40} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
            </Field>
            <Field label="Devices" htmlFor="np-devices">
              <Select
                id="np-devices"
                value={devices.length}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setDevices(DEVICE_PRESETS.slice(0, n).map((d) => d.id));
                }}
              >
                <option value={1}>1 preset</option>
                <option value={2}>2 presets (desktop + mobile)</option>
                <option value={4}>4 presets</option>
                <option value={13}>All 13 presets</option>
              </Select>
            </Field>
          </div>
          {error ? <ErrorNote>{error}</ErrorNote> : null}
        </form>
      </Dialog>
      {dialog}
    </div>
  );
}
