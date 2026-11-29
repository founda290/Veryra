import Link from 'next/link';
import { IconScan, IconImage, IconLayers, IconSpark, IconSliders, IconCompare, IconExport, IconShield, IconArrowless } from '@/components/marketing-icons';

const WORKFLOW = [
  {
    icon: IconScan,
    step: '01',
    title: 'Paste URL',
    body: 'A public URL is validated, DNS-resolved and re-checked against the SSRF policy before anything is fetched.',
  },
  { icon: IconLayers, step: '02', title: 'Scan', body: 'Sitemaps, robots.txt and internal links are crawled inside hard page, depth and duration limits.' },
  {
    icon: IconImage,
    step: '03',
    title: 'Capture',
    body: 'Real Chromium renders each page at every selected device preset — full-page, viewport and per-section.',
  },
  {
    icon: IconSpark,
    step: '04',
    title: 'Analyse',
    body: 'Computed styles are measured: contrast, type scale, spacing, overflow, alt text, labels, target sizes.',
  },
  {
    icon: IconSliders,
    step: '05',
    title: 'Redesign',
    body: 'Validated design operations render an isolated preview from the captured snapshot. The live site is untouched.',
  },
  { icon: IconCompare, step: '06', title: 'Compare', body: 'Pixel diff, heatmaps, band analysis and a drag slider on matching viewports and device scale.' },
  { icon: IconExport, step: '07', title: 'Export', body: 'Markdown, JSON tokens, CSS variables, PDF, PNG/JPEG/WebP/AVIF and a ZIP handoff for coding agents.' },
];

const CAPABILITIES = [
  {
    title: 'Website intelligence',
    body: 'Discovered, queued, captured, failed, skipped and blocked URLs are tracked separately. A partial scan is reported as partial — Veyra never claims a complete site scan when limits were reached.',
    points: ['Sitemap + robots-aware discovery', 'Depth, page and duration limits', 'Redirect and normalisation handling', 'Honest per-page status'],
  },
  {
    title: 'Multi-device capture',
    body: 'Thirteen device presets across desktop, tablet and mobile with real device-scale factors and touch emulation. Engine availability is probed at runtime, so an unavailable engine is shown as unavailable.',
    points: [
      '1920→360px presets + custom viewports',
      'Full-page, viewport and section crops',
      'Chromium today; Firefox/WebKit via the Docker worker',
      'Emulation is labelled, never sold as a physical device',
    ],
  },
  {
    title: 'Measured design audit',
    body: 'Findings cite the value that produced them — a contrast ratio, a count of distinct font sizes, an overflow in pixels. Estimates are labelled as estimates and never presented as accessibility scores.',
    points: [
      'Spacing, typography, colour, layout',
      'Navigation, components, visual assets',
      'Responsiveness and accessibility',
      'Accept, reject, dismiss, revisit',
    ],
  },
  {
    title: 'Isolated redesign lab',
    body: 'Variations hold an ordered operation log with an undo pointer. Previews render from the captured HTML snapshot inside a sandboxed browser context with generated CSS overrides.',
    points: ['14 validated operation types', 'Rule-based and AI-suggested directions', 'Revision history, duplicate, restore', 'Original capture is immutable'],
  },
];

export default function LandingPage() {
  return (
    <div className="flex flex-col">
      {/* ------------------------------------------------------------ hero */}
      <section className="relative overflow-hidden border-b" style={{ borderColor: 'var(--color-border)' }}>
        <div className="grid-lines pointer-events-none absolute inset-0 opacity-[0.35]" aria-hidden />
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{ background: 'linear-gradient(90deg, transparent, var(--color-accent), transparent)' }}
          aria-hidden
        />
        <div className="relative mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:py-24">
          <div className="flex flex-col gap-6">
            <span className="chip w-fit" style={{ borderColor: 'var(--color-accent)', color: 'var(--color-accent)' }}>
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: 'var(--color-accent)' }} />
              Website intelligence · visual inspection · redesign studio
            </span>
            <h1 className="font-display text-[length:var(--text-display)] font-semibold leading-[1.02] tracking-[-0.035em]">
              See deeper.
              <br />
              <span style={{ color: 'var(--color-accent)' }}>Design better.</span>
            </h1>
            <p className="max-w-xl text-lg text-2">
              Paste any public URL. Veyra crawls it, captures it across devices and browser engines, measures its design, proposes evidence-backed fixes, lets
              you redesign it in isolation — then hands the whole thing to your engineers as tokens, specs and real screenshots.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link href="/login?mode=signup" className="btn btn-primary btn-lg">
                Start a scan <IconArrowless size={15} />
              </Link>
              <Link href="/how-it-works" className="btn btn-secondary btn-lg">
                How it works
              </Link>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-5 sm:grid-cols-4" style={{ borderColor: 'var(--color-border)' }}>
              {[
                ['13', 'device presets'],
                ['3', 'browser engines'],
                ['50+', 'design skills'],
                ['8', 'export formats'],
              ].map(([v, l]) => (
                <div key={l} className="flex flex-col">
                  <dt className="mono text-xl" style={{ color: 'var(--color-accent)' }}>
                    {v}
                  </dt>
                  <dd className="text-xs text-muted">{l}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Terminal-style proof of the pipeline — real command, real output shape */}
          <div className="panel relative overflow-hidden" style={{ boxShadow: 'var(--shadow-lg)' }}>
            <div className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--color-border-strong)' }} />
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--color-border-strong)' }} />
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--color-border-strong)' }} />
              <span className="mono ml-2 text-[10px] text-muted">veyra — scan pipeline</span>
            </div>
            <pre className="mono overflow-x-auto px-3 py-3 text-[11px] leading-relaxed" style={{ color: 'var(--color-text-2)' }}>
              {`$ veyra scan https://example.com --mode site

  discovery     sitemap.xml           37 urls
                robots.txt            2 disallow rules
                internal links        depth<=2
                queued                10 pages  (limit 10)
  capture       chromium 1440x900     ok   1.8s
                chromium  390x844     ok   1.4s
                webkit    390x844     unavailable -> reported
  sections      header nav hero
                features pricing cta footer
  profile       fonts 4  sizes 19  colours 14
                contrast 3.1:1        FAIL AA
                overflow  0px         pass
  audit         11 findings  2 critical  4 high
  redesign      variation "calm premium"  6 ops
                preview rendered      ok
  export        handoff.zip           2.4 MB

  status        completed (partial: page limit reached)`}
            </pre>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------- workflow */}
      <section className="border-b py-16 lg:py-20" style={{ borderColor: 'var(--color-border)' }}>
        <div className="mx-auto w-full max-w-[1200px] px-4">
          <header className="mb-10 flex flex-col gap-2">
            <span className="label">The workflow</span>
            <h2 className="text-[length:var(--text-3xl)]">Paste URL → scan → capture → inspect → analyse → redesign → compare → export</h2>
            <p className="max-w-2xl text-2">Every step produces an artefact you can inspect. No step is a placeholder.</p>
          </header>
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {WORKFLOW.map(({ icon: Icon, step, title, body }) => (
              <li key={step} className="panel flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--color-accent)' }}>
                    <Icon size={17} />
                  </span>
                  <span className="mono text-[10px] text-muted">{step}</span>
                </div>
                <h3 className="text-md">{title}</h3>
                <p className="text-sm text-2">{body}</p>
              </li>
            ))}
            <li className="panel flex flex-col gap-2 p-4" style={{ borderColor: 'var(--color-accent)' }}>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--color-accent)' }}>
                  <IconShield size={17} />
                </span>
                <span className="mono text-[10px] text-muted">08</span>
              </div>
              <h3 className="text-md">Implement</h3>
              <p className="text-sm text-2">
                The handoff package tells your team or coding agent what to change, what to preserve and how to verify it — without inventing your file paths.
              </p>
            </li>
          </ol>
        </div>
      </section>

      {/* ---------------------------------------------------- capabilities */}
      <section className="border-b py-16 lg:py-20" style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg-2)' }}>
        <div className="mx-auto grid w-full max-w-[1200px] gap-4 px-4 lg:grid-cols-2">
          {CAPABILITIES.map((c) => (
            <article key={c.title} className="panel flex flex-col gap-3 p-5">
              <h3 className="text-xl">{c.title}</h3>
              <p className="text-sm text-2">{c.body}</p>
              <ul className="mt-auto flex flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--color-border)' }}>
                {c.points.map((p) => (
                  <li key={p} className="flex items-start gap-2 text-sm text-2">
                    <span className="mono mt-0.5 shrink-0" style={{ color: 'var(--color-accent)' }}>
                      ›
                    </span>
                    {p}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------- honesty */}
      <section className="py-16 lg:py-20">
        <div className="mx-auto w-full max-w-[1200px] px-4">
          <div className="panel grid gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="flex flex-col gap-3">
              <span className="label">What Veyra will not do</span>
              <h2 className="text-[length:var(--text-2xl)]">Honest capability boundaries</h2>
              <p className="text-sm text-2">A tool that overstates itself is worse than no tool. These limits are enforced in code and surfaced in the UI.</p>
            </div>
            <ul className="flex flex-col gap-2.5 text-sm">
              {[
                'It never modifies the website you scan. Redesigns render in an isolated preview from a captured snapshot.',
                'It never claims a full-site scan when page, depth or task limits were hit — the scan is marked partial.',
                'It never presents an emulated viewport as a physical device, or WebKit emulation as Safari on Android.',
                'It never fabricates AI output. With no provider configured, deterministic measured analysis still works and says so.',
                'It never stores screenshots permanently by default; captures are temporary until you explicitly save them.',
                'It never runs arbitrary AI-generated JavaScript. Design changes come from a validated operation vocabulary.',
              ].map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-2">
                  <span className="mono mt-0.5 shrink-0" style={{ color: 'var(--color-error)' }}>
                    ✕
                  </span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- cta */}
      <section className="border-t py-16" style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg-2)' }}>
        <div className="mx-auto flex w-full max-w-[1200px] flex-col items-start gap-5 px-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-1.5">
            <h2 className="text-[length:var(--text-2xl)]">Run your first scan in under a minute</h2>
            <p className="max-w-xl text-2">
              Free-first infrastructure: self-hostable workers, Postgres with row-level security, and any OpenAI-compatible model endpoint you already have —
              including local ones.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link href="/login?mode=signup" className="btn btn-primary btn-lg">
              Create an account
            </Link>
            <Link href="/pricing" className="btn btn-secondary btn-lg">
              Quotas & limits
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
