import type { Metadata } from 'next';
import { PageHeader, StepList, Callout, CtaBand, SpecTable } from '@/components/marketing';

export const metadata: Metadata = {
  title: 'How it works',
  description: 'The exact path a URL takes through Veyra — discovery, capture, analysis, redesign, comparison and export.',
};

const PIPELINE = [
  {
    title: 'Validate and re-validate the URL',
    body: 'The URL is parsed, normalised (fragments dropped, query policy applied, trailing-slash rules consistent) and checked for embedded credentials. DNS is resolved and every resolved address is tested against the SSRF blocklist. Redirects are re-validated hop by hop, so a public URL cannot be used to reach a private address.',
    meta: 'src/lib/url-utils.ts · src/lib/ssrf.ts',
  },
  {
    title: 'Discover pages inside hard limits',
    body: 'sitemap.xml (plus sitemaps advertised by robots.txt and up to three nested sitemaps) is read first, then same-origin internal links are followed breadth-first up to the configured depth. URLs are normalised into a visited registry; excluded patterns and robots-disallowed paths are recorded but never fetched for capture.',
    meta: 'src/lib/discovery.ts',
  },
  {
    title: 'Queue capture tasks',
    body: 'Each page × device preset × engine × capture type combination becomes a capture task with an idempotency key. Tasks are queued rather than executed inside the request, with a per-scan task ceiling. The scan is marked partial when either the page limit or the task ceiling is reached.',
    meta: 'src/lib/queue.ts · src/lib/scanner.ts',
  },
  {
    title: 'Render and capture in an isolated context',
    body: 'A fresh browser page is opened per task with the preset viewport, device scale factor and user agent. The readiness strategy is applied (domcontentloaded, load, or networkidle2 with a timeout fallback), followed by an explicit delay and a scroll-through pass to trigger lazy media. Screenshots are taken as PNG and their real dimensions read from the image header.',
    meta: 'src/lib/browser.ts',
  },
  {
    title: 'Extract sections and the design profile',
    body: 'Two in-page passes collect data: a section detector using semantic elements, ARIA roles, class and id patterns and bounding geometry, and a profile extractor reading computed styles for typography, colour, spacing, layout, container width and accessibility signals. The HTML snapshot is stored for later isolated previews.',
    meta: 'src/lib/browser.ts · page_sections · design_profiles · html_snapshots',
  },
  {
    title: 'Analyse deterministically, then optionally narrate',
    body: 'The profile is turned into findings by rules that cite their measurement: contrast ratio, distinct font-size count, gap variety, overflow in pixels, missing alt text, unlabelled inputs, heading order, sub-24px targets. If an AI provider is configured, a narrative summary is added and labelled with provider and model. If not, the measured findings stand alone and the absence is stated.',
    meta: 'src/lib/analysis.ts · src/lib/ai.ts',
  },
  {
    title: 'Redesign in isolation',
    body: 'A variation holds an ordered operation log and an undo pointer. Instructions from the UI or the assistant are schema-validated into operations, converted to CSS overrides, injected before </head> of the stored snapshot and re-rendered in a sandboxed context. The original capture, snapshot and scan metadata are immutable.',
    meta: 'src/lib/redesign.ts · src/lib/operations.ts · src/lib/assistant.ts',
  },
  {
    title: 'Compare with normalised pixels',
    body: 'Baseline and proposed captures are resized to matching dimensions, optional dynamic regions are masked, and a per-pixel delta above the tolerance produces a changed-pixel count, percentage, heatmap, overlay and side-by-side composite. Vertical band analysis localises layout shift.',
    meta: 'src/lib/image.ts',
  },
  {
    title: 'Export a handoff package',
    body: 'Markdown (19 sections), JSON tokens, CSS variables, PDF, single or batched PNG/JPEG/WebP/AVIF, and a ZIP containing README, DESIGN-SPEC, IMPLEMENTATION, DESIGN-TOKENS.json, CHANGES.json, RESPONSIVE-SPEC, VALIDATION, variation.css and SCREENSHOTS/ with a checksummed index.',
    meta: 'src/lib/exports.ts',
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <PageHeader
        eyebrow="Pipeline"
        title="How a URL becomes a design handoff"
        lede="Nine stages, each producing an inspectable artefact. Every stage names the module that implements it, so the claims can be checked against the code."
      />

      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-4 py-14">
        <StepList steps={PIPELINE} />

        <div className="grid gap-4 lg:grid-cols-2">
          <Callout tone="warn" title="Limits are part of the result">
            Page limits, depth limits, per-scan task ceilings and per-user concurrency caps all exist. When one is hit, the scan record carries{' '}
            <code className="mono">limitReached: true</code> and a note explaining exactly what was not scanned. A scan that reached its page limit is reported
            as partial, never as a complete site scan.
          </Callout>
          <Callout tone="ok" title="Nothing is simulated">
            Screenshots come from a real browser render. Findings come from computed styles read out of that render. Previews come from re-rendering a stored
            snapshot with generated CSS. Exports contain the actual image bytes. Where a step cannot run — an unavailable engine, an unconfigured model, a
            failed render — the failure is surfaced verbatim.
          </Callout>
        </div>

        <section className="flex flex-col gap-3">
          <h2 className="text-[length:var(--text-2xl)]">Queue and worker topology</h2>
          <p className="max-w-3xl text-2">
            Work is distributed through eight queue types so expensive work never blocks cheap work. Redis + BullMQ is used when{' '}
            <code className="mono">REDIS_URL</code> is configured; otherwise the same job contract runs against the durable job table with a poll-mode worker.
          </p>
          <SpecTable
            head={['Queue', 'Runs on', 'Work', 'Ceiling']}
            rows={[
              ['scan-discovery', 'discovery worker', 'sitemap, robots, link BFS, task expansion', 'page + depth limits'],
              ['page-capture', 'browser worker', 'navigation, render, screenshot, extraction', 'WORKER_CONCURRENCY'],
              ['section-extraction', 'browser worker', 'crop selected sections from a capture', 'per request'],
              ['image-processing', 'image worker', 'thumbnails, format conversion', 'size + dimension caps'],
              ['visual-comparison', 'image worker', 'pixel diff, heatmap, bands', 'per comparison'],
              ['ai-analysis', 'AI worker', 'measured findings + optional narrative', 'provider quota'],
              ['design-preview', 'browser worker', 're-render snapshot with overrides', 'per variation revision'],
              ['export-generation', 'export worker', 'markdown, tokens, PDF, ZIP', 'export TTL'],
            ]}
          />
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-[length:var(--text-2xl)]">What happens on failure</h2>
          <SpecTable
            head={['Failure', 'Classification', 'Behaviour']}
            rows={[
              ['Navigation timeout', 'retryable', 'Task retried up to maxAttempts with exponential backoff and jitter, then marked failed with the reason'],
              ['Engine unavailable', 'permanent', 'Task fails immediately with engine-unavailable; no silent substitution of another engine'],
              ['SSRF block after DNS', 'permanent', 'Page marked blocked, task failed, event written to the audit log'],
              ['robots.txt disallow', 'policy', 'Page marked blocked before any capture task runs'],
              ['Preview render error', 'retryable', 'Variation status set to failed; operations remain in the revision log and can be re-rendered or undone'],
              ['AI provider error', 'retryable then circuit-broken', 'Retried, then the provider circuit opens; the caller is told AI is unavailable and why'],
              ['Job exceeds attempts', 'dead-letter', 'Job moves to dead state with the last error retained for inspection'],
            ]}
          />
        </section>
      </div>

      <CtaBand
        title="See the boundaries we hold"
        body="Security, retention and quota behaviour are documented as precisely as the features themselves."
        primary={{ href: '/security', label: 'Security model' }}
        secondary={{ href: '/pricing', label: 'Quotas & limits' }}
      />
    </>
  );
}
