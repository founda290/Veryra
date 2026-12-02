import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader, Callout, SpecTable } from '@/components/marketing';

export const metadata: Metadata = {
  title: 'Pricing & quotas',
  description: 'Veyra is free-first and self-hostable. These are the real resource limits and how to change them.',
};

export default function PricingPage() {
  return (
    <>
      <PageHeader
        title="Free-first, with limits stated plainly"
        lede="Veyra is MIT licensed and runs entirely on free-tier or self-hosted infrastructure. Nothing here is unlimited — free tiers have ceilings, and Veyra reports them instead of hiding them."
        actions={
          <Link href="/login?mode=signup" className="btn btn-primary btn-lg">
            Start free
          </Link>
        }
      />

      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-4 py-14">
        <section className="grid gap-4 lg:grid-cols-3">
          {[
            {
              name: 'Self-hosted',
              price: '$0',
              note: 'MIT licence, your infrastructure — the highest plan',
              lines: [
                'Scan and capture ceilings uncapped: your hardware is the limit',
                'Capture worker as plain Node — GitHub Actions workflow or a VM',
                'Postgres + Supabase Storage, or bring your own',
                'Any OpenAI-compatible model, including local, with the AI budget gate off',
                'Every feature in the repository',
              ],
              cta: { href: '/docs/deployment', label: 'Deployment guide' },
              primary: false,
            },
            {
              name: 'Managed free tier',
              price: '$0',
              note: 'Default quotas, configurable — the default plan',
              lines: [
                '2 concurrent scans per user',
                'Up to 40 pages per scan',
                'Up to 240 capture tasks per scan',
                'Screenshots temporary for 24h',
                'Exports retained 72h',
                'AI only if you supply a provider key, capped at 500k tokens/user/day',
              ],
              cta: { href: '/login?mode=signup', label: 'Create an account' },
              primary: true,
            },
            {
              name: 'Team (roadmap)',
              price: 'not sold yet',
              note: 'Designed for, not implemented',
              lines: [
                'Shared project workspaces',
                'Per-member roles',
                'Pooled quota and fair scheduling',
                'Longer retention policies',
                'Status: schema-ready, not built',
              ],
              cta: { href: '/docs/roadmap', label: 'See the roadmap' },
              primary: false,
            },
          ].map((t) => (
            <article key={t.name} className="panel flex flex-col gap-4 p-5" style={t.primary ? { borderColor: 'var(--color-accent)' } : undefined}>
              <div className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-lg">{t.name}</h2>
                  {t.primary ? (
                    <span className="chip" style={{ borderColor: 'var(--color-accent)', color: 'var(--color-accent)' }}>
                      default
                    </span>
                  ) : null}
                </div>
                <span className="mono text-2xl" style={{ color: 'var(--color-accent)' }}>
                  {t.price}
                </span>
                <span className="text-xs text-muted">{t.note}</span>
              </div>
              <ul className="flex flex-1 flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--color-border)' }}>
                {t.lines.map((l) => (
                  <li key={l} className="flex items-start gap-2 text-sm text-2">
                    <span className="mono shrink-0" style={{ color: 'var(--color-accent)' }}>
                      ›
                    </span>
                    {l}
                  </li>
                ))}
              </ul>
              <Link href={t.cta.href} className={`btn ${t.primary ? 'btn-primary' : 'btn-secondary'}`}>
                {t.cta.label}
              </Link>
            </article>
          ))}
        </section>

        <Callout tone="warn" title="No hidden paid fallback">
          Veyra never silently upgrades you to a paid model, never tops up a balance and never routes to a provider you did not configure. If a provider fails
          or exhausts its quota, the request reports the failure and offers another
          <em> configured </em> model only when you have allowed that routing. Scanning, capture, inspection, comparison and export all work with no AI provider
          at all.
        </Callout>

        <section className="flex flex-col gap-3">
          <h2 className="text-[length:var(--text-2xl)]">Default quotas and the variables that change them</h2>
          <Callout tone="info" title="How plans resolve">
            A plan is the quota profile this deployment runs with, not a purchase. It resolves from <span className="mono">VEYRA_PLAN</span> when set; otherwise
            a deployment without Supabase auth (a single operator on their own machine) runs the self-hosted profile with uncapped scan and capture ceilings,
            and a Supabase deployment runs the managed profile above. Every limit can still be overridden by its environment variable, and the active plan and
            numbers are reported by <span className="mono">/api/meta</span> and <span className="mono">/settings/usage</span>.
          </Callout>
          <SpecTable
            head={['Limit', 'Default', 'Environment variable', 'What happens at the limit']}
            rows={[
              ['Concurrent scans per user', '2', 'MAX_ACTIVE_SCANS_PER_USER', 'New scan rejected with an explicit backpressure message; nothing is lost'],
              ['Pages per scan', '40', 'MAX_PAGES_PER_SCAN', 'Scan marked partial with a note explaining what was not scanned'],
              ['Capture tasks per scan', '240', 'MAX_CAPTURES_PER_SCAN', 'Remaining device/engine combinations are not scheduled; noted on the scan'],
              ['Crawl depth', '6', 'per-scan configuration', 'Deeper links are discovered but not queued'],
              ['Worker concurrency', '2', 'WORKER_CONCURRENCY', 'Additional jobs wait in the queue rather than overloading the browser pool'],
              ['Job attempts', '3', 'per-job maxAttempts', 'Job moves to dead state with the last error retained'],
              ['Screenshot TTL', '24h', 'SCREENSHOT_TTL_HOURS', 'Temporary captures and their objects are purged'],
              ['Export TTL', '72h', 'EXPORT_TTL_HOURS', 'Export files are removed after expiry'],
              ['Image size cap', '25 MB', 'MAX_IMAGE_BYTES', 'Larger uploads are rejected before decoding'],
              ['Image dimension cap', '20000 px', 'MAX_IMAGE_DIMENSION', 'Absurd dimensions are rejected'],
              ['AI request timeout', '60s', 'provider timeoutMs / OPENAI_COMPATIBLE_TIMEOUT_MS', 'Request fails, is retried, then the provider circuit opens'],
              ['AI circuit breaker', '3 failures / 2 min', 'AI_BREAKER_THRESHOLD, AI_BREAKER_COOLDOWN_MS', 'Provider skipped until the cooldown elapses'],
            ]}
          />
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-[length:var(--text-2xl)]">Where the real costs are</h2>
          <div className="grid gap-3 lg:grid-cols-3">
            {[
              {
                title: 'Browser compute',
                body: 'Captures are CPU and memory bound. A full-page capture at 1440×900 costs roughly 1–3 seconds of a worker core. This is the dominant cost, and it is why captures are queued, concurrency-capped and never run inside a web request.',
              },
              {
                title: 'Storage',
                body: 'A full-page PNG at desktop width is typically 0.5–4 MB. Temporary TTLs, WebP thumbnails, checksum-based de-duplication and lifecycle rules keep this bounded. Saved assets are the only permanent storage.',
              },
              {
                title: 'Model usage',
                body: 'Token usage and an estimated cost are recorded per request against your own provider. Veyra adds no margin and has no metered plan — you pay your provider directly, and usage is visible in the app.',
              },
            ].map((c) => (
              <article key={c.title} className="panel flex flex-col gap-2 p-4">
                <h3 className="text-md">{c.title}</h3>
                <p className="text-sm text-2">{c.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-[length:var(--text-2xl)]">Free-tier infrastructure that works today</h2>
          <SpecTable
            head={['Layer', 'Free option', 'Constraint to plan around']}
            rows={[
              ['Frontend + API', 'Vercel hobby plan', 'Serverless duration limits — browsers must not run here'],
              ['Database + auth + storage', 'Supabase free plan', '2 active projects per account, 500 MB database, paused after inactivity'],
              ['Browser worker', 'Any Docker host (Fly.io, Railway, a VPS, your laptop)', '1 CPU / 1 GB is enough for concurrency 1–2'],
              ['Queue', 'Redis-compatible free tier, or the built-in durable job table', 'Poll mode trades latency for zero extra infrastructure'],
              ['Models', 'Any OpenAI-compatible endpoint, including Ollama or LM Studio locally', 'Vision capability is required for screenshot narrative'],
              ['Object storage', 'Local filesystem, or Cloudflare R2 free allowance', 'Signed URLs and lifecycle rules are the production path'],
            ]}
          />
        </section>
      </div>
    </>
  );
}
