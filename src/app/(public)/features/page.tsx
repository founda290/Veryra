import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader, FeatureSection, SpecTable } from '@/components/marketing';
import { DEVICE_PRESETS, BROWSER_PROFILES } from '@/lib/devices';
import { OPERATION_TYPES } from '@/lib/operations';
import { SKILLS } from '@/lib/skills';
import { SUPPORTED_FORMATS } from '@/lib/image';

export const metadata: Metadata = {
  title: 'Features',
  description: 'Every Veyra capability, with the limits and honest boundaries of each one.',
};

export default function FeaturesPage() {
  return (
    <>
      <PageHeader
        eyebrow="Capabilities"
        title="A complete inspection and redesign pipeline"
        lede="Each module below is implemented and wired end to end. Where a capability depends on infrastructure you have not deployed yet, that dependency is stated instead of hidden."
      />

      <div className="mx-auto w-full max-w-[1200px] px-4 pb-20">
        <FeatureSection
          id="scanner"
          title="Website scanner"
          body="Accepts a public URL, validates it, resolves DNS and re-validates the resolved address before any request leaves the worker. Discovery uses sitemaps first, then robots.txt rules, then same-origin internal links inside hard limits."
          points={[
            'Modes: single page, entire site, or a selected URL list',
            'Limits: max pages, crawl depth, per-domain requests, total scan duration',
            'URL normalisation, fragment de-duplication, query-parameter policy, exclusion patterns',
            'Redirect detection with the final URL and HTTP status recorded per page',
            'robots.txt disallow matches are marked blocked — they are never captured',
            'Distinct states: discovered, queued, processing, captured, failed, skipped, blocked',
          ]}
        />

        <FeatureSection
          id="devices"
          title="Multi-device capture"
          body="Thirteen presets with real device-scale factors, touch and mobile emulation flags, plus custom viewports. Captures keep full metadata so every image can be traced back to its conditions."
          points={[
            'Capture types: full-page, viewport, section crop, element and custom region',
            'Readiness strategies: domcontentloaded, load, or networkidle2 with a timeout fallback',
            'Scroll-through pass to trigger lazy-loaded media before capture',
            'Metadata: URL, page id, viewport, engine, preset, scale factor, timestamp, format, dimensions, status',
            'Partial or incomplete captures are flagged rather than presented as clean',
          ]}
        >
          <SpecTable
            head={['Preset', 'Viewport', 'Scale', 'Mobile', 'Touch', 'Note']}
            rows={DEVICE_PRESETS.map((d) => [
              d.name,
              `${d.width}×${d.height}`,
              `${d.deviceScaleFactor}×`,
              d.isMobile ? 'yes' : 'no',
              d.hasTouch ? 'yes' : 'no',
              d.emulationNote,
            ])}
          />
        </FeatureSection>

        <FeatureSection
          id="engines"
          title="Browser engines"
          body="Chromium runs in-process through puppeteer-core and @sparticuz/chromium, in the app server and in the Docker worker. Firefox and WebKit require Playwright browser builds, which the worker image installs; until then the UI reports them as unavailable rather than silently substituting Chromium."
          points={[
            'Profiles are configuration records, not hardcoded branches',
            'Availability is probed at runtime and reported per profile',
            'Per-task isolated browser contexts; no shared cookies, storage or auth state',
            'Android Chrome emulation is labelled as emulation; WebKit iOS is never called Safari on Android',
            'Physical-device testing is a future device-farm integration, not a current claim',
          ]}
        >
          <SpecTable
            head={['Profile', 'Engine', 'Status', 'Note']}
            rows={BROWSER_PROFILES.map((p) => [p.name, p.engine, p.available ? 'available in-process' : 'worker image required', p.availabilityNote])}
          />
        </FeatureSection>

        <FeatureSection
          id="sections"
          title="Section detection and inspection"
          body="Sections are detected from semantic elements, ARIA roles, class and id patterns, and element geometry, with a confidence value per detection. A manual region selector covers anything the detector misses."
          points={[
            'Detected types: header, navigation, hero, about, features, services, products, portfolio, testimonials, pricing, statistics, FAQ, CTA, blog, contact, footer',
            'Each section is cropped into its own artefact for isolated analysis',
            'Manual rectangular region selection reports coordinates in capture CSS pixels',
            'Multiple regions can be selected and analysed independently',
            'Surrounding context is preserved in the design profile so contrast and spacing judgements stay accurate',
          ]}
        />

        <FeatureSection
          id="audit"
          title="Design audit and recommendations"
          body="Analysis runs over computed styles captured from the live render. Every finding carries evidence, a priority, a confidence value and an explicit basis — measured or estimated."
          points={[
            'Categories: spacing, typography, colour, layout, navigation, components, visual assets, responsiveness, accessibility',
            'Priorities: critical, high, medium, low, informational',
            'Scopes: full site, page, section, device, typography, colour, spacing, responsive, accessibility',
            'Filter by category and priority; accept, reject, dismiss and revisit findings',
            'Optional AI narrative is added only when a provider is configured, and is labelled with provider and model',
          ]}
        />

        <FeatureSection
          id="redesign"
          title="Redesign laboratory"
          body="Variations hold an ordered log of validated design operations with an undo pointer. Previews render from the captured HTML snapshot inside an isolated browser context with generated CSS overrides — the original capture and the live site are never modified."
          points={[
            `Operation vocabulary: ${OPERATION_TYPES.join(', ')}`,
            'Every operation is schema-validated; invalid values are rejected with the reason',
            'Undo, redo, restore revision, duplicate, rename, delete',
            'Design tokens are derived from the applied operations',
            'Rule-based alternative directions are derived from measured values; AI directions are labelled as AI',
            'Where a page cannot be reconstructed faithfully, the limitation is stated instead of implied accuracy',
          ]}
        />

        <FeatureSection
          id="assistant"
          title="Conversational assistant"
          body="The assistant receives the active project, page, section, device, variation, current tokens and existing findings. It may only emit operations from the fixed vocabulary; it cannot execute JavaScript, and page text is passed as untrusted data."
          points={[
            'Ambiguous instructions produce one focused clarification instead of a destructive guess',
            'If the preview renderer fails, the assistant says so and never claims the change was applied',
            'Without a configured provider, a deterministic parser handles common instructions and discloses that it is not a model',
            'Skill routing loads only the relevant craft skills per turn',
          ]}
        />

        <FeatureSection
          id="comparison"
          title="Visual comparison"
          body="Comparisons normalise dimensions and device scale, then produce pixel diffs, heatmaps, overlays, side-by-side renders and vertical band analysis for layout shift."
          points={[
            'Drag slider, side-by-side, overlay and heatmap views',
            'Tolerance threshold avoids reporting compression noise as change',
            'Optional masking of dynamic regions — timestamps, rotating banners, live counters',
            'Dimension mismatches are reported explicitly rather than silently stretched',
          ]}
        />

        <FeatureSection
          id="exports"
          title="Export and developer handoff"
          body={`Exports are generated from real captured data and real image files. Supported: ${SUPPORTED_FORMATS.join(', ').toUpperCase()}, PDF, Markdown, JSON tokens, CSS variables and a ZIP handoff package.`}
          points={[
            'The 19-section Markdown handoff document, generated from measured data',
            'ZIP package: README, DESIGN-SPEC, IMPLEMENTATION, DESIGN-TOKENS.json, CHANGES.json, RESPONSIVE-SPEC, VALIDATION, variation.css and SCREENSHOTS/ with an index',
            'Agent-specific briefs for OpenCode, Codex and Claude Code',
            'No repository paths or source files are invented — selectors and tokens are provided instead',
            'Exports expire on a configurable TTL',
          ]}
        />

        <FeatureSection
          id="skills"
          title="Skill ecosystem"
          body={`${SKILLS.length} curated design and engineering skills, each recording name, source, licence, version, purpose, dependencies, supported tasks, limitations and the guidance text injected into prompts. A router selects the relevant subset per task.`}
          points={[
            'All built-in skills are authored in this repository under its MIT licence',
            'External skills require a completed inspection record with a verified licence before registration',
            'External skill content is treated as untrusted data and never merged into system instructions',
            'Design guidance is kept separate from executable operations',
          ]}
        />

        <div className="mt-12 flex flex-wrap items-center gap-3 border-t pt-8" style={{ borderColor: 'var(--color-border)' }}>
          <Link href="/how-it-works" className="btn btn-secondary">
            See how it works
          </Link>
          <Link href="/security" className="btn btn-secondary">
            Security model
          </Link>
          <Link href="/login?mode=signup" className="btn btn-primary">
            Start scanning
          </Link>
        </div>
      </div>
    </>
  );
}
