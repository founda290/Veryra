# Veyra

**See deeper. Design better.**

Veyra is an AI-powered Website Intelligence, Visual Inspection and Redesign Studio. You paste a public URL; Veyra discovers the site, captures it in a real browser across device presets, detects sections, measures the design, produces evidence-backed findings, and lets you redesign the page in an isolated preview — then exports the work as a report, design tokens, CSS, a PDF, images or a coding-agent handoff.

Nothing in Veyra is simulated. When a capability cannot run in the current environment — no launchable browser, no AI provider, no Supabase project — the product says so in the UI, the API and these documents, and the rest of the pipeline keeps working.

---

## Contents

- [What it does](#what-it-does)
- [Quick start](#quick-start)
- [Honest status of this build](#honest-status-of-this-build)
- [Architecture in one page](#architecture-in-one-page)
- [Repository layout](#repository-layout)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Documentation](#documentation)
- [Security](#security)
- [Testing](#testing)
- [Licence](#licence)

---

## What it does

| Stage        | What actually runs                                                                                                                                                                                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Discover** | Seed URL → `robots.txt`, XML sitemap (including sitemap indexes) and same-origin internal links, bounded by max pages, max depth and exclusion patterns. Off-origin, non-page and blocked URLs are dropped and counted.                                                                                                                                                  |
| **Capture**  | Real Chromium renders via `puppeteer-core` + `@sparticuz/chromium`. 13 device presets (desktop, tablet, mobile) with true device scale factors, full-page and viewport captures, configurable readiness (`domcontentloaded` / `load` / `networkidle` + settle delay).                                                                                                    |
| **Detect**   | Section detection over the rendered DOM with bounding boxes and per-section confidence, plus a measured design profile: type scale, palette, spacing rhythm, container width, overflow, accessibility signals.                                                                                                                                                           |
| **Audit**    | Deterministic analysis over the measured profile — contrast ratios computed per WCAG 2.2, scale fragmentation, spacing inconsistency, missing alt text, heading order, touch targets, horizontal overflow. Every finding cites its evidence and states whether it is `measured` or `estimated`. An optional AI provider adds narrative; it never replaces a measurement. |
| **Inspect**  | Zoomable viewer with section overlays, manual region cropping, format conversion, cross-device/cross-engine pixel comparison (heatmap, overlay, side-by-side) and vertical band analysis for layout-shift localisation.                                                                                                                                                  |
| **Redesign** | Isolated variations rendered from the captured HTML snapshot with generated CSS overrides. 10 style operations, schema-validated; ordered history with undo, redo and restore-to-revision; rule-based directions derived from the measured profile; conversational assistant that produces the same validated operations.                                                |
| **Export**   | Markdown handoff, JSON design tokens, CSS variables + overrides, PDF report, PNG/JPEG/WebP/AVIF images, and a ZIP handoff for a coding agent (generic, OpenCode, Codex CLI or Claude Code).                                                                                                                                                                              |
| **Govern**   | SSRF policy, Row Level Security, ownership checks on every route, rate limits, audit log, retention TTLs with explicit save consent, structured JSON logs with redaction.                                                                                                                                                                                                |

The original website is **never** modified. Veyra has no deploy step and writes nothing to your repository; the ZIP is a brief for your own engineer or agent.

---

## Quick start

```bash
git clone https://github.com/founda290/Veryra.git veyra && cd veyra
npm install
cp .env.example .env.local
npm run dev            # http://localhost:3000
```

With no environment variables at all, Veyra starts in **local development mode**:

- persistence → JSON file store at `.data/veyra.json`
- objects → `.data/storage/`
- auth → one documented development identity (`dev@veyra.local` / `veyra-local-dev`)
- queue → in-process, same job contract (retries, backoff, idempotency keys, dead-letter)
- AI → not configured; deterministic analysis and the rule-based parser do the work and disclose it

Sign in at `/login`, create a project, paste a public URL and start a scan.

### Scanning a local fixture

The SSRF policy blocks loopback by default. To scan a local test site:

```bash
VEYRA_ALLOW_LOCALHOST=1 npm run dev
npm run smoke          # serves its own fixture site and exercises the whole pipeline
```

`VEYRA_ALLOW_LOCALHOST=1` widens the policy to loopback **only** — private, link-local, metadata and reserved ranges stay blocked. It is a development escape hatch and must never be set in production.

### Production-shaped local stack

```bash
docker compose up --build      # postgres + redis + web + worker
npm run db:migrate             # applies supabase/migrations
```

---

## Honest status of this build

What is implemented and verified:

- **34 API routes**, **19 pages**, **26 server modules**, **22 React components**, **200 automated tests** passing (`npm test`, ~4 s), `tsc --noEmit` and `eslint .` clean.
- The app runs end to end in this sandbox: local sign-in, project creation, scan orchestration, discovery, queueing, auditing, exports and the assistant were all exercised against a live `next dev` server over HTTP.
- Capture is implemented with a real browser (`@sparticuz/chromium` + `puppeteer-core`) — but see the Chromium row below: in _this_ sandbox the browser binary does not start, so captures fail loudly and honestly rather than being simulated.
- Audit, comparison, redesign, export and retention paths covered by integration tests that run the real modules against a real store and real image processing (sharp).
- Postgres schema complete: 20 tables, owner-scoped RLS policies, check constraints mirroring the code's unions, hot-path indexes, `set_updated_at()` trigger and a retention function.

Known limitations, stated plainly:

| Limitation                                | Why                                                                                                                                                                                                                                                                                                                                                                                   | What still works                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Postgres is live; artefacts are not**   | The Supabase project `veyra` (`pczlchgagtyijadpbzqt`, `eu-west-2`, free) carries the real schema — 20 tables, RLS on every one, 22 policies, 47 indexes — and the deployed app answers `backend=postgres supabase-configured`.                                                                                                                                                        | Object bytes (captures, previews, exports) still go to local disk, which on Vercel is per-instance `/tmp`. `ROADMAP.md` item 5 is the remote object-store adapter. The **write path is verified by `tests/store-postgres.it.test.ts`**, which needs the two Supabase secrets to run in CI; the deployed read path is verified live.                                                                                                                           |
| **No browser can launch in this sandbox** | The Chromium binary shipped by `@sparticuz/chromium` dies on start (SIGBUS, empty stderr) and Playwright's download host is not on the egress allowlist. Real NSS/NSPR libraries are absent; stubbing them (a dev-only expedient documented in `BROWSER-ENGINE.md`) does not help. The container images install genuine libraries, so this is an environment limit, not a code limit. | Everything up to the browser boundary runs for real: discovery, SSRF checks, queueing, retries, section/profile plumbing, image processing, comparison, exports. A scan against `https://example.com/` was run live and finished `failed` with `errorSummary: "1 of 1 page(s) failed: https://example.com/ (capture-error)"` — the true outcome, never a fabricated capture. Firefox/WebKit are represented as profiles with `available: false` and a reason. |
| **No AI provider is configured**          | No API key is present in this environment.                                                                                                                                                                                                                                                                                                                                            | Measured analysis, capture, comparison, exports and rule-based redesign directions are unaffected. The assistant falls back to a deterministic parser that supports a documented subset of phrasings, says so in every reply, and asks for clarification instead of inventing operations.                                                                                                                                                                     |
| **Deployed to Vercel — web tier only**    | The web app is live at **https://veyra-theta-gray.vercel.app** (project `veyra`, production, built from `main`). A serverless function cannot run a browser and `/tmp` is per-instance, so this deployment is a UI/API demo tier — it says so itself in `/api/health` → `host.warnings` and in a dashboard alert.                                                                     | Everything except captures works there; sign in with `dev@veyra.local` / `veyra-local-dev`. Durable, capture-capable operation needs the Docker stack (`docker-compose.yml`) or a hosted worker beside it, plus Supabase and a remote object store. `DEPLOYMENT.md` §5.2 and §13 are the runbook and the status.                                                                                                                                              |
| **Local auth is single-identity**         | Supabase Auth is not configured.                                                                                                                                                                                                                                                                                                                                                      | `@supabase/ssr` sign-in, sign-up, email verification and the OAuth callback route are implemented and activate as soon as the Supabase env vars exist. Local mode is refused in production unless `VEYRA_ALLOW_LOCAL_AUTH=1` is set explicitly.                                                                                                                                                                                                               |

---

## Architecture in one page

```
Browser ── Next.js App Router (RSC + client workspaces)
              │
              ├── /api/* route handlers ── ownership + rate limit + validation
              │        │
              │        ├── src/lib/scanner.ts    discovery → capture → sections → audit
              │        ├── src/lib/redesign.ts   validated operations, revisions, previews
              │        ├── src/lib/assistant.ts  instruction → schema-validated operations
              │        ├── src/lib/exports.ts    md · json · css · pdf · images · zip
              │        └── src/lib/queue.ts      enqueue with idempotency keys
              │                 │
              │                 └── job types: scan-discovery · page-capture ·
              │                     section-extraction · image-processing ·
              │                     visual-comparison · ai-analysis ·
              │                     design-preview · export-generation
              │
              ├── src/lib/store.ts   Store interface → postgresStore() | fileStore()
              ├── src/lib/storage.ts object store (captures, previews, exports)
              ├── src/lib/browser.ts Chromium lifecycle, capture, isolated preview
              ├── src/lib/ssrf.ts    DNS resolution + IP range enforcement
              └── src/lib/ai.ts      providers, routing, circuit breaker, structured output

workers/browser-worker.ts ── same job contract, no HTTP (scale independently)
```

Design decisions and their reasoning: [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Repository layout

```
src/
  app/
    (public)/          marketing site + login + /docs reader
    (app)/             authenticated workspaces (dashboard, projects, settings)
    api/               34 route handlers
    auth/callback/     Supabase code exchange
    layout.tsx         fonts, theme, toast provider
  components/          22 components (viewer, compare slider, chat, workspaces, UI kit)
  lib/                 26 server modules (domain logic; no React)
  proxy.ts             session refresh + protected-route redirects (Next 16 `proxy` convention)
supabase/migrations/   0001_init.sql (20 tables, RLS, indexes, triggers)
                       0002_cascade_integrity.sql (missing FKs → real cascade)
scripts/               migrate.ts · seed.ts · smoke.ts
workers/               browser-worker.ts
tests/                 15 files, 208 tests
*.md                   the 14 engineering documents listed below
```

---

## Configuration

Every variable is optional; the defaults are documented in [`.env.example`](.env.example) and the effective values of this running instance are shown at `/settings`.

| Group       | Variables                                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Persistence | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `VEYRA_DATA_FILE`, `VEYRA_STORAGE_DIR`                                                                         |
| Auth        | `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SESSION_SECRET`, `LOCAL_USER_EMAIL`, `LOCAL_USER_PASSWORD`, `VEYRA_ALLOW_LOCAL_AUTH`                                                                  |
| AI          | `VEYRA_AI_PROVIDERS`, `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY`, `OPENAI_COMPATIBLE_MODEL`, `VEYRA_AI_MODEL_*`, `VEYRA_AI_TIMEOUT_MS`                                   |
| Queue       | `REDIS_URL`, `WORKER_CONCURRENCY`, `WORKER_POLL_MS`, `MAINTENANCE_INTERVAL_MS`                                                                                                          |
| Browser     | `BROWSER_TIMEOUT_MS`, `CHROMIUM_PATH`, `VEYRA_ALLOW_LOCALHOST`, `HEALTH_PROBE_BROWSER`                                                                                                  |
| Limits      | `MAX_PAGES_PER_SCAN` (40), `MAX_CAPTURES_PER_SCAN` (240), `MAX_ACTIVE_SCANS_PER_USER` (2), `SCREENSHOT_TTL_HOURS` (24), `EXPORT_TTL_HOURS` (72), `MAX_REQUEST_BYTES`, `MAX_IMAGE_BYTES` |
| Ops         | `VEYRA_LOG_LEVEL`, `VEYRA_ADMIN_EMAILS`, `VEYRA_MAINTENANCE_TOKEN`, `VEYRA_OUTPUT_STANDALONE`                                                                                           |

---

## Scripts

```bash
npm run dev          # next dev on :3000
npm run build        # production build
npm start            # serve the build
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm test             # vitest run (208 tests)
npm run test:coverage
npm run format       # prettier --write
npm run worker       # standalone queue/browser worker
npm run db:migrate   # apply supabase/migrations (--status, --file, --force)
npm run db:seed      # create a demo project (--url to queue a real scan, --reset)
npm run smoke        # end-to-end test against a running instance
```

`npm run smoke` is the fastest way to see the truth about an environment: it serves its own fixture site, signs in, scans, inspects, compares, audits, redesigns, exports and cleans up — and reports each step as **PASS**, **FAIL** or **SKIP with a reason**.

---

## Documentation

| Document                                   | Contents                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)         | Services, data flow, module boundaries, key decisions and their trade-offs                                          |
| [DATABASE.md](DATABASE.md)                 | Schema, RLS policies, indexes, migrations, retention, the two store backends                                        |
| [SECURITY.md](SECURITY.md)                 | Threat model, SSRF policy, browser isolation, auth, access control, prompt injection, skill supply chain, retention |
| [BROWSER-ENGINE.md](BROWSER-ENGINE.md)     | Capture pipeline, readiness strategies, engine availability, partial captures, worker isolation                     |
| [AI-ORCHESTRATION.md](AI-ORCHESTRATION.md) | Providers, routing, quotas, structured operations, circuit breaker, honest failure modes                            |
| [API.md](API.md)                           | Every route, its contract, error semantics and rate limits                                                          |
| [SCALING.md](SCALING.md)                   | Queues, backpressure, autoscaling, caching, reliability, cost ceilings                                              |
| [DEPLOYMENT.md](DEPLOYMENT.md)             | Environments, secrets, Vercel, Docker, CI/CD, verification and rollback                                             |
| [TESTING.md](TESTING.md)                   | Unit, integration, browser, visual, security and E2E strategy                                                       |
| [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md)       | Tokens, typography, components, responsive and accessibility rules                                                  |
| [CONTRIBUTING.md](CONTRIBUTING.md)         | Conventions, review, phase discipline                                                                               |
| [ROADMAP.md](ROADMAP.md)                   | Phase status, what ships next, known limitations                                                                    |
| [CHANGELOG.md](CHANGELOG.md)               | Release history                                                                                                     |

The same documents are served in-app at `/docs` (rendered from the repository files through an allowlist).

---

## Security

Summary — full detail in [SECURITY.md](SECURITY.md):

- **SSRF**: loopback, private, link-local, cloud-metadata and reserved ranges blocked before any request; IPv6, IPv4-mapped, 6to4, Teredo and NAT64 addresses resolved to the IPv4 they carry; every redirect hop re-validated; non-80/443 refused in production; robots.txt honoured.
- **Access control**: ownership resolved server-side on every route; Row Level Security in Postgres; foreign resources return `404`, not `403`, so existence is not leaked.
- **Browser isolation**: no credentials are injected into captures; previews render a stored snapshot with generated CSS, never the live site; images served with `no-store`, `X-Robots-Tag: noindex`.
- **AI**: model output is schema-validated before it can touch a variation; untrusted page text is never merged into system instructions; prompt-injection attempts can at worst produce a rejected operation.
- **Retention**: captures are temporary by default (24h) and purged with their objects; saving is explicit consent; exports expire (72h).
- **Headers**: strict CSP (`script-src 'self'`, no third-party CDNs), HSTS, COOP/CORP, no external fonts.

---

## Testing

```bash
npm test        # 15 files · 208 tests · ~4s
npm run smoke   # end-to-end against a running instance
```

Coverage and strategy: [TESTING.md](TESTING.md). The suite includes security regression tests (SSRF ranges, log redaction, markdown escaping, CSS-injection hardening, ownership scoping) and integration tests that run the real audit, comparison, redesign, export and retention paths.

---

## Licence

MIT © 2026 founda290. See [LICENSE](LICENSE).

The bundled skill library (64 entries) is authored in this repository under the same MIT licence. External skills can only be registered with a completed inspection record and are treated as untrusted data.
