'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, Field, Input, Panel, Stat, Textarea, Dialog, Select, Chip, ErrorNote, InfoNote, useToast } from './ui';
import { IconScan, IconFolder, IconSpark, IconImage, IconLayers, IconGauge, IconDevice, IconExport } from './icons';
import { DEVICE_PRESETS, DEFAULT_SCAN_CONFIG } from '@/lib/devices';

interface Stats {
  projects: number;
  scans: number;
  activeScans: number;
  captured: number;
  failed: number;
  openFindings: number;
  savedAssets: number;
  temporaryScreenshots: number;
  aiRequests: number;
}

export function DashboardClient({
  stats,
  limits,
}: {
  stats: Stats;
  limits: { maxActiveScansPerUser: number; maxPagesPerScan: number; screenshotTtlHours: number };
}) {
  const router = useRouter();
  const { push } = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<'site' | 'single' | 'selected'>('site');
  const [maxPages, setMaxPages] = useState(DEFAULT_SCAN_CONFIG.maxPages);
  const [maxDepth, setMaxDepth] = useState(DEFAULT_SCAN_CONFIG.maxDepth);
  const [devices, setDevices] = useState<string[]>(DEFAULT_SCAN_CONFIG.devices);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('A project name is required.');
      return;
    }
    if (!url.trim()) {
      setError('A public URL to scan is required.');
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
          url: url.trim(),
          config: { mode, maxPages, maxDepth, devices, engines: ['chromium'] },
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      if (json?.scan?.error) {
        push(`Project created, but the scan was not queued: ${json.scan.error}`, 'error');
      } else {
        push('Project created and scan queued', 'ok');
      }
      setOpen(false);
      router.push(`/projects/${json.project.id}/scan${json.scan?.id ? `?scanId=${json.scan.id}` : ''}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the project.');
    } finally {
      setBusy(false);
    }
  }

  function toggleDevice(id: string) {
    setDevices((prev) => (prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]));
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Projects" value={stats.projects} hint={`${stats.scans} scan(s)`} />
        <Stat
          label="Active scans"
          value={stats.activeScans}
          tone={stats.activeScans >= limits.maxActiveScansPerUser ? 'warn' : 'ok'}
          hint={`limit ${limits.maxActiveScansPerUser} per user`}
        />
        <Stat label="Captures" value={stats.captured} tone="ok" hint={`${stats.failed} failed task(s)`} />
        <Stat label="Open findings" value={stats.openFindings} tone={stats.openFindings ? 'warn' : 'ok'} hint="measured, awaiting review" />
        <Stat label="Saved assets" value={stats.savedAssets} hint={`${stats.temporaryScreenshots} temporary (${limits.screenshotTtlHours}h TTL)`} />
        <Stat label="AI requests" value={stats.aiRequests} hint="token usage tracked per provider" />
      </div>

      <Panel
        title="Quick scan"
        actions={
          <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
            <IconScan size={14} /> New project & scan
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <InfoNote>
            Veyra scans <strong>publicly accessible</strong> URLs only. Loopback, private, link-local, cloud-metadata and reserved addresses are blocked before
            any request leaves the worker, and every redirect hop is re-validated. Pages are limited to <span className="mono">{limits.maxPagesPerScan}</span>{' '}
            per scan and <span className="mono">{limits.maxActiveScansPerUser}</span> scans run concurrently per user.
          </InfoNote>
          <div className="flex flex-wrap gap-2">
            <Link href="/projects" className="btn btn-secondary btn-sm">
              <IconFolder size={14} /> All projects
            </Link>
            <Link href="/settings/usage" className="btn btn-secondary btn-sm">
              <IconGauge size={14} /> Usage & quotas
            </Link>
            <Link href="/docs/browser-engine" className="btn btn-ghost btn-sm">
              <IconDevice size={14} /> Engine availability
            </Link>
            <Link href="/docs/api" className="btn btn-ghost btn-sm">
              <IconExport size={14} /> API reference
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: 'var(--color-border)' }}>
            <span className="label">Device presets</span>
            {DEVICE_PRESETS.slice(0, 6).map((d) => (
              <Chip
                key={d.id}
                active={devices.includes(d.id)}
                onClick={() => toggleDevice(d.id)}
                title={`${d.width}×${d.height} @${d.deviceScaleFactor}x — ${d.emulationNote}`}
              >
                {d.name}
              </Chip>
            ))}
            <span className="mono ml-auto text-[10px] text-muted">{devices.length} selected</span>
          </div>
        </div>
      </Panel>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New project"
        width="max-w-2xl"
        description="Create a project and queue its first scan. You can adjust limits, devices and engines on the scan page afterwards."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={create} loading={busy} disabled={busy || !name.trim() || !url.trim()}>
              <IconScan size={15} /> Create & scan
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-3.5" onSubmit={create} noValidate>
          <Field label="Project name" htmlFor="p-name" required>
            <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Marketing site redesign" maxLength={120} />
          </Field>
          <Field label="Description" htmlFor="p-desc" hint="Optional context used in exports and the assistant prompt.">
            <Textarea
              id="p-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={600}
              placeholder="B2B SaaS marketing site, 6 pages, refresh before the Q3 campaign."
            />
          </Field>
          <Field label="Website URL" htmlFor="p-url" required hint="Public http(s) URL. Private and internal addresses are blocked by policy.">
            <Input id="p-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Scan mode" htmlFor="p-mode">
              <Select id="p-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="site">Entire site (sitemap + links)</option>
                <option value="single">Single page only</option>
                <option value="selected">Selected URLs</option>
              </Select>
            </Field>
            <Field label="Max pages" htmlFor="p-pages" hint={`Cap ${limits.maxPagesPerScan}`}>
              <Input id="p-pages" type="number" min={1} max={limits.maxPagesPerScan} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
            </Field>
            <Field label="Max depth" htmlFor="p-depth" hint="0 = seed only">
              <Input id="p-depth" type="number" min={0} max={6} value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value))} />
            </Field>
          </div>
          <Field label="Device presets" hint="Emulated viewports with real device scale factors — not physical devices.">
            <div className="flex flex-wrap gap-1.5">
              {DEVICE_PRESETS.map((d) => (
                <Chip
                  key={d.id}
                  active={devices.includes(d.id)}
                  onClick={() => toggleDevice(d.id)}
                  title={`${d.width}×${d.height} @${d.deviceScaleFactor}x · ${d.category}`}
                >
                  {d.name}
                </Chip>
              ))}
            </div>
          </Field>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <IconLayers size={13} /> Engine: Chromium (probed at runtime) · Firefox and WebKit require the Playwright worker image
            <IconSpark size={13} /> Measured audit runs automatically after capture
            <IconImage size={13} /> Captures are temporary for {limits.screenshotTtlHours}h unless saved
          </div>
          {error ? <ErrorNote>{error}</ErrorNote> : null}
        </form>
      </Dialog>
    </>
  );
}
