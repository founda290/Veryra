import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionUser, supabaseAuthConfigured, localAuthAllowed, SESSION_COOKIE } from '@/lib/auth';
import { getStore, supabaseConfigured } from '@/lib/store';
import { aiStatus } from '@/lib/ai';
import { queueStats } from '@/lib/queue';
import { probeEngines } from '@/lib/browser';
import { DEVICE_PRESETS, BROWSER_PROFILES, DEFAULT_SCAN_CONFIG } from '@/lib/devices';
import { scanLimits } from '@/lib/scanner';
import { formatCap } from '@/lib/plans';
import { MAX_BODY_BYTES } from '@/lib/api';
import { SUPPORTED_FORMATS } from '@/lib/image';
import { storageInfo } from '@/lib/storage';
import { workerDispatchInfo } from '@/lib/worker-dispatch';
import { Panel, Chip, Stat, InfoNote } from '@/components/ui';
import { ByokProviders } from '@/components/ByokProviders';
import { BYOK_PRESETS, byokConfigured } from '@/lib/byok';
import { IconShield, IconLock, IconLayers, IconDevice, IconSpark, IconGauge, IconExport, IconCode } from '@/components/icons';

export const metadata: Metadata = { title: 'Settings' };
export const dynamic = 'force-dynamic';

function envFlag(name: string): { set: boolean; value: string } {
  const raw = process.env[name];
  return { set: Boolean(raw), value: raw ? (/(KEY|SECRET|TOKEN|PASSWORD)/.test(name) ? 'set (redacted)' : raw) : 'not set' };
}

export default async function SettingsPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');

  const store = getStore();
  const limits = scanLimits();
  const ai = aiStatus();
  const queue = queueStats();
  const objects = storageInfo();
  const dispatch = workerDispatchInfo();
  const engines = await probeEngines();
  const projects = await store.listProjects(user.id);

  const envRows = [
    { group: 'Persistence', name: 'NEXT_PUBLIC_SUPABASE_URL', ...envFlag('NEXT_PUBLIC_SUPABASE_URL') },
    { group: 'Persistence', name: 'SUPABASE_SERVICE_ROLE_KEY', ...envFlag('SUPABASE_SERVICE_ROLE_KEY') },
    { group: 'Objects', name: 'SUPABASE_STORAGE_BUCKET', ...envFlag('SUPABASE_STORAGE_BUCKET') },
    { group: 'Objects', name: 'VEYRA_OBJECT_STORE', ...envFlag('VEYRA_OBJECT_STORE') },
    { group: 'Objects', name: 'VEYRA_STORAGE_DIR', ...envFlag('VEYRA_STORAGE_DIR') },
    { group: 'Auth', name: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', ...envFlag('NEXT_PUBLIC_SUPABASE_ANON_KEY') },
    { group: 'Auth', name: 'SESSION_SECRET', ...envFlag('SESSION_SECRET') },
    { group: 'Auth', name: 'LOCAL_USER_EMAIL', ...envFlag('LOCAL_USER_EMAIL') },
    { group: 'Auth', name: 'LOCAL_USER_PASSWORD', ...envFlag('LOCAL_USER_PASSWORD') },
    { group: 'Auth', name: 'VEYRA_ALLOW_LOCAL_AUTH', ...envFlag('VEYRA_ALLOW_LOCAL_AUTH') },
    { group: 'AI', name: 'VEYRA_AI_PROVIDERS', ...envFlag('VEYRA_AI_PROVIDERS') },
    { group: 'AI', name: 'OPENAI_COMPATIBLE_BASE_URL', ...envFlag('OPENAI_COMPATIBLE_BASE_URL') },
    { group: 'AI', name: 'OPENAI_COMPATIBLE_API_KEY', ...envFlag('OPENAI_COMPATIBLE_API_KEY') },
    { group: 'Queue', name: 'REDIS_URL', ...envFlag('REDIS_URL') },
    { group: 'Browser', name: 'VEYRA_ALLOW_LOCALHOST', ...envFlag('VEYRA_ALLOW_LOCALHOST') },
    { group: 'Browser', name: 'BROWSER_TIMEOUT_MS', ...envFlag('BROWSER_TIMEOUT_MS') },
    { group: 'Browser', name: 'WORKER_CONCURRENCY', ...envFlag('WORKER_CONCURRENCY') },
    { group: 'Limits', name: 'MAX_PAGES_PER_SCAN', ...envFlag('MAX_PAGES_PER_SCAN') },
    { group: 'Limits', name: 'MAX_CAPTURES_PER_SCAN', ...envFlag('MAX_CAPTURES_PER_SCAN') },
    { group: 'Limits', name: 'MAX_ACTIVE_SCANS_PER_USER', ...envFlag('MAX_ACTIVE_SCANS_PER_USER') },
    { group: 'Limits', name: 'SCREENSHOT_TTL_HOURS', ...envFlag('SCREENSHOT_TTL_HOURS') },
    { group: 'Limits', name: 'EXPORT_TTL_HOURS', ...envFlag('EXPORT_TTL_HOURS') },
    { group: 'Admin', name: 'VEYRA_ADMIN_EMAILS', ...envFlag('VEYRA_ADMIN_EMAILS') },
    { group: 'Admin', name: 'VEYRA_MAINTENANCE_TOKEN', ...envFlag('VEYRA_MAINTENANCE_TOKEN') },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-3 py-5 sm:px-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Settings</span>
          <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">Deployment configuration</h1>
          <p className="max-w-2xl text-sm text-2">
            Everything below is read from this running instance — environment, probes and store state. Nothing here is illustrative: if a capability is
            unavailable it says so and explains what to configure.
          </p>
        </div>
        <Link href="/settings/usage" className="btn btn-secondary btn-sm">
          <IconGauge size={14} /> Usage & quotas
        </Link>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        <Stat label="Identity" value={user.mode === 'supabase' ? 'Supabase' : 'Local'} tone={user.mode === 'supabase' ? 'ok' : 'warn'} hint={user.email} />
        <Stat
          label="Persistence"
          value={store.backend === 'postgres' ? 'Postgres' : 'File'}
          tone={store.backend === 'postgres' ? 'ok' : 'warn'}
          hint={store.backend === 'postgres' ? 'Supabase service role' : 'JSON file in the writable directory'}
        />
        <Stat
          label="Object store"
          value={objects.remote ? 'Supabase bucket' : 'Local disk'}
          tone={objects.remote ? 'ok' : 'warn'}
          hint={objects.remote ? `bucket ${objects.bucket}` : `${objects.root} — not shared, not durable on serverless`}
        />
        <Stat
          label="AI"
          value={ai.configured ? 'Configured' : 'Not configured'}
          tone={ai.configured ? 'ok' : 'warn'}
          hint={ai.configured ? ai.providers.map((p) => p.id).join(', ') : 'deterministic analysis only'}
        />
        <Stat
          label="Queue"
          value={queue.redisConfigured ? 'Redis' : 'In-process'}
          tone={queue.redisConfigured ? 'ok' : 'warn'}
          hint={`concurrency ${queue.maxConcurrency} · running ${queue.running}`}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconLock size={14} /> Authentication
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip active={supabaseAuthConfigured()}>Supabase Auth {supabaseAuthConfigured() ? 'enabled' : 'not configured'}</Chip>
              <Chip active={!supabaseAuthConfigured() && localAuthAllowed()}>Local mode {localAuthAllowed() ? 'enabled' : 'disabled'}</Chip>
              <Chip>cookie {SESSION_COOKIE}</Chip>
              <Chip>identity {user.id.slice(0, 8)}</Chip>
            </div>
            {supabaseAuthConfigured() ? (
              <InfoNote tone="ok">
                Sessions come from Supabase Auth (HttpOnly cookies refreshed by the request proxy). Ownership is derived server-side and Row Level Security
                scopes every table to the authenticated identity.
              </InfoNote>
            ) : (
              <InfoNote tone="warn">
                Supabase is not configured, so this deployment authenticates a <strong>single documented development identity</strong>. Every record belongs to
                it. To enable real multi-user accounts set <span className="mono">NEXT_PUBLIC_SUPABASE_URL</span> and{' '}
                <span className="mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</span>, then apply <span className="mono">supabase/migrations</span>.
              </InfoNote>
            )}
            <ul className="flex flex-col gap-1 text-xs text-2">
              <li>
                · Local mode is refused in production unless <span className="mono">VEYRA_ALLOW_LOCAL_AUTH=1</span> is set explicitly.
              </li>
              <li>· Password hashing uses HMAC-signed session cookies; the password itself is never stored in a cookie.</li>
              <li>
                · Sign-out clears the cookie server-side (<span className="mono">POST /api/auth/signout</span>).
              </li>
            </ul>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconLayers size={14} /> Persistence & retention
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip active={supabaseConfigured()}>Supabase configured</Chip>
              <Chip>backend {store.backend}</Chip>
              <Chip>projects {projects.length}</Chip>
              <Chip>capture TTL {limits.screenshotTtlHours}h</Chip>
              <Chip>export TTL {limits.exportTtlHours}h</Chip>
            </div>
            <InfoNote>
              Captures are <strong>temporary by default</strong> and are purged after {limits.screenshotTtlHours}h by the maintenance job. Saving a capture is
              explicit consent and copies the object to a permanent key. Exports live {limits.exportTtlHours}h. HTML snapshots are retained with the scan
              because previews depend on them.
            </InfoNote>
            <ul className="flex flex-col gap-1 text-xs text-2">
              <li>
                · Object bytes use the <span className="mono">{objects.backend}</span> backend
                {objects.remote ? (
                  <>
                    {' '}
                    — private bucket <span className="mono">{objects.bucket}</span>, no storage policies, served only through ownership-checked API routes.
                  </>
                ) : (
                  <>
                    {' '}
                    — <span className="mono">{objects.root}</span> (git-ignored). Local disk is per-instance: on a serverless host artefacts are lost when the
                    instance is recycled. Supabase Storage is used automatically whenever service credentials are present;{' '}
                    <span className="mono">VEYRA_OBJECT_STORE=local</span> forces disk.
                  </>
                )}
              </li>
              <li>
                · Schema: <span className="mono">supabase/migrations/0001_init.sql</span> + <span className="mono">0002_cascade_integrity.sql</span> +{' '}
                <span className="mono">0003_storage_bucket.sql</span>.
              </li>
              <li>· Postgres backend uses the service role with snake_case column mapping; RLS applies to direct client access.</li>
            </ul>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconSpark size={14} /> AI orchestration
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            {ai.providers.length === 0 ? (
              <InfoNote tone="warn">
                No provider is configured. Measured analysis, capture, comparison, exports and the rule-based redesign directions all work without a model;
                conversational instructions fall back to Veyra’s deterministic parser, and every response says which engine produced it.
              </InfoNote>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {ai.providers.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-1.5 rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                    <span className="mono text-xs">{p.name}</span>
                    <Chip active={!p.circuitOpen}>{p.circuitOpen ? 'circuit open' : 'healthy'}</Chip>
                    {p.models.map((m) => (
                      <Chip key={m.id}>
                        <span className="mono">{m.id}</span>
                      </Chip>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(ai.routing).map(([task, model]) => (
                <Chip key={task}>
                  <span className="mono">
                    {task} → {model ?? 'none'}
                  </span>
                </Chip>
              ))}
            </div>
            <p className="text-xs text-2">
              Model output is always schema-validated before it can touch a variation. Unsupported operations are rejected and reported, never silently applied.
            </p>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconLock size={14} /> Bring your own key
            </span>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-2">
              Paste an API key from any supported provider and your own key is used first for your AI requests — ahead of any operator-configured provider. Keys
              are encrypted at rest and never leave the server.
            </p>
            <ByokProviders presets={BYOK_PRESETS} storageReady={byokConfigured()} />
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconDevice size={14} /> Browser engines (probed now)
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <ul className="flex flex-col gap-1.5">
              {engines.map((e) => (
                <li key={e.engine} className="flex flex-wrap items-center gap-1.5 rounded-md border p-2" style={{ borderColor: 'var(--color-border)' }}>
                  <span className="mono text-xs">{e.engine}</span>
                  <Chip active={e.available}>{e.available ? 'available' : 'unavailable'}</Chip>
                  <span className="mono text-[10px] text-muted">{e.detail}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-1.5">
              {BROWSER_PROFILES.map((b) => (
                <Chip key={b.id} active={b.available} title={b.availabilityNote}>
                  <span className="mono">{b.id}</span>
                </Chip>
              ))}
            </div>
            <p className="text-xs text-2">
              {DEVICE_PRESETS.length} device presets are emulated viewports with real scale factors and user agents — not physical devices. Firefox and WebKit
              require the Playwright worker image; captures on unavailable engines fail with a recorded error instead of silently substituting Chromium.
            </p>
            <InfoNote tone={dispatch.configured ? 'info' : 'warn'}>
              {dispatch.configured ? (
                <>
                  Browser jobs auto-dispatch to the GitHub Actions worker (<span className="mono">{dispatch.repo}</span> @{' '}
                  <span className="mono">{dispatch.ref}</span>) and results appear here when the run drains the queue.
                </>
              ) : (
                <>
                  Browser jobs queue for an external worker. Set <span className="mono">GITHUB_WORKER_TOKEN</span> (with{' '}
                  <span className="mono">actions:write</span>) for automatic dispatch, or run <span className="mono">npm run worker</span> anywhere a browser
                  can start.
                </>
              )}
            </InfoNote>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconShield size={14} /> Request & scanning policy
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              <Chip>plan {limits.planName}</Chip>
              <Chip>max pages/scan {formatCap(limits.maxPages)}</Chip>
              <Chip>max captures/scan {formatCap(limits.maxCaptures)}</Chip>
              <Chip>active scans/user {formatCap(limits.maxActiveScans)}</Chip>
              <Chip>request body {Math.round(MAX_BODY_BYTES / 1024)} KB</Chip>
              <Chip>default devices {DEFAULT_SCAN_CONFIG.devices.join(', ')}</Chip>
            </div>
            <ul className="flex flex-col gap-1 text-xs text-2">
              <li>
                · SSRF: loopback, private, link-local, cloud-metadata and reserved ranges are blocked before any request; every redirect hop is re-validated.
              </li>
              <li>· Non-80/443 ports are refused in production.</li>
              <li>
                · <span className="mono">VEYRA_ALLOW_LOCALHOST=1</span> is a development escape hatch for loopback only.
              </li>
              <li>· robots.txt directives are honoured; blocked pages are listed with their reason.</li>
              <li>
                · CSP: <span className="mono">default-src &apos;self&apos;</span>, <span className="mono">script-src &apos;self&apos;</span>,{' '}
                <span className="mono">font-src &apos;self&apos; data:</span> — no third-party CDNs.
              </li>
            </ul>
          </div>
        </Panel>

        <Panel
          title={
            <span className="flex items-center gap-1.5">
              <IconExport size={14} /> Export capability
            </span>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              {['markdown', 'json', 'css', 'pdf', 'zip', ...SUPPORTED_FORMATS].map((t) => (
                <Chip key={t}>
                  <span className="mono">{t}</span>
                </Chip>
              ))}
            </div>
            <p className="text-xs text-2">
              Exports run as background jobs and are stored for {limits.exportTtlHours}h. The ZIP handoff is a brief for your own coding agent — Veyra never
              claims to have written files into a repository or deployed a change.
            </p>
          </div>
        </Panel>
      </div>

      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <IconCode size={14} /> Environment
          </span>
        }
        dense
      >
        <div className="overflow-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Group</th>
                <th>Variable</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {envRows.map((r) => (
                <tr key={r.name}>
                  <td className="mono text-xs">{r.group}</td>
                  <td className="mono text-xs">{r.name}</td>
                  <td className="mono text-xs" style={{ color: r.set ? 'var(--color-success)' : 'var(--color-text-muted)' }}>
                    {r.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t px-2.5 py-2 text-[10px] text-muted" style={{ borderColor: 'var(--color-border)' }}>
          Secrets are shown as “set (redacted)” and their values are never rendered. Copy <span className="mono">.env.example</span> to{' '}
          <span className="mono">.env.local</span> and restart to change any of these.
        </p>
      </Panel>
    </div>
  );
}
