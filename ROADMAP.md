# Roadmap

Phases, what actually shipped, what is next, and what is explicitly not planned. Statuses are dated and evidence-linked: an item is **Done** only when code plus tests or a verification command exist.

Last updated: **2026-11-28**.

- [Phase status](#phase-status)
- [Phase 1 — Foundation](#phase-1--foundation)
- [Phase 2 — Capture pipeline](#phase-2--capture-pipeline)
- [Phase 3 — Analysis and inspection](#phase-3--analysis-and-inspection)
- [Phase 4 — Redesign lab](#phase-4--redesign-lab)
- [Phase 5 — AI assistant](#phase-5--ai-assistant)
- [Phase 6 — Exports and handoff](#phase-6--exports-and-handoff)
- [Phase 7 — Production readiness](#phase-7--production-readiness)
- [Next up](#next-up)
- [Backlog](#backlog)
- [Not planned](#not-planned)
- [Blockers](#blockers)

---

## Phase status

| Phase                     | Status                                              | Evidence                                                                                                                |
| ------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1 · Foundation            | ✅ Done                                             | 26 lib modules, `tsc --noEmit` clean, `eslint` clean                                                                    |
| 2 · Capture pipeline      | ⚠️ Implemented; no browser launches in this sandbox | `probeEngines()`, `npm run smoke` capture steps report SKIP/FAIL with the real reason                                   |
| 3 · Analysis & inspection | ✅ Done                                             | `tests/analysis.test.ts`, `tests/image.test.ts`, `tests/pipeline.test.ts`                                               |
| 4 · Redesign lab          | ✅ Done                                             | 12 redesign tests in `tests/pipeline.test.ts`                                                                           |
| 5 · AI assistant          | ⚠️ Done but unexercised                             | Parser tested (14 tests); no provider configured in this environment                                                    |
| 6 · Exports & handoff     | ✅ Done                                             | 7 export tests incl. ZIP structure and failure honesty                                                                  |
| 7 · Production readiness  | ⚠️ Partial                                          | CI green incl. real-Chromium e2e; web tier live on Vercel **on real Postgres + Supabase Storage**; no hosted worker yet |

Totals today: 34 API routes · 19 pages · 26 lib modules · 22 components · 20 tables · 64 skills · 13 device presets · 14 operation types · **227 tests passing** · 14 engineering documents.

---

## Phase 1 — Foundation

✅ Done.

- Next.js 16 + React 19 + TypeScript strict, Tailwind with a token layer, self-hosted variable fonts (CSP-compatible).
- Domain model in `types.ts` covering scans, pages, tasks, screenshots, sections, profiles, audits, findings, variations, operations, conversations, usage, exports, assets, jobs.
- Structured JSON logger with field-name and value-shape redaction (`tests/logger.test.ts`).
- URL utilities: normalisation, same-origin (scheme-aware), link/sitemap/robots parsing, exclusions (`tests/url-utils.test.ts`, 15 tests).
- SSRF policy: IPv4 + IPv6 range enforcement, IPv4-embedded IPv6 (mapped/6to4/Teredo/NAT64), blocked hostnames, port policy, DNS check, `safeFetch` with per-hop re-validation (`tests/ssrf.test.ts`, 17 tests).
- 13 device presets and 5 browser profiles with honest availability notes (`tests/devices-skills.test.ts`).
- Design system: tokens, component classes, a 20-piece UI kit, ~40 inline icons (DESIGN-SYSTEM.md).
- Public marketing site (landing, features, how-it-works, security, pricing), login, and an in-app `/docs` reader rendering these documents through an allowlist.
- Security headers and CSP, per-route cache policy, standalone output behind a flag.

---

## Phase 2 — Capture pipeline

✅ Chromium done · ⚠️ multi-engine blocked.

- Discovery: seed → robots.txt → sitemap (incl. indexes) → same-origin links, bounded by max pages/depth, exclusions, asset filtering, SSRF re-check per URL.
- Capture tasks: pages × devices × engines × capture types, each with an idempotency key; expansion bounded by `MAX_CAPTURES_PER_SCAN`, overflow sets `limitReached` and records a note.
- Real Chromium renders (`puppeteer-core` + `@sparticuz/chromium`), fresh page per capture, readiness strategies plus settle delay plus a scroll pass for lazy content.
- **Partial-capture detection**: document height measured and compared against the PNG header height; `partial` plus `documentHeight`/`requestedHeight`/`capturedHeight` recorded, warning rendered in the viewer.
- Section detection with bounding boxes and confidence; measured design profile; HTML snapshot stored for previews.
- Object storage with path confinement, atomic writes, checksums and prefix deletion; thumbnails via sharp.
- Queue: priorities, concurrency gate, exponential backoff with jitter, **enforced idempotency**, dead-lettering (`tests/queue.test.ts`).
- Standalone worker (`workers/browser-worker.ts`) with job claiming, heartbeat, retention purge and graceful drain.
- Per-page recapture endpoint that creates real tasks and refuses to exceed the capture ceiling.

⚠️ **Blocked**: Firefox and WebKit. Playwright browser downloads fail in this environment, so both are reported `available: false` with a reason and a capture task on either fails loudly instead of substituting Chromium. The implementation plan is BROWSER-ENGINE.md §12.

---

## Phase 3 — Analysis and inspection

✅ Done.

- Full colour parser (hex 3/4/6/8, `rgb()/rgba()`, `hsl()/hsla()`, named, keywords) with range validation, and WCAG 2.2 contrast ratios (`tests/analysis.test.ts`).
- Deterministic audit over the measured profile: contrast, palette size, type-scale fragmentation, font-family sprawl, spacing rhythm, container width, horizontal overflow, alt text, heading order, input labels, touch targets — each with evidence, priority, confidence and a `measured`/`estimated` basis.
- Optional AI narrative layered on top; `aiEnhanced`/`aiModel` recorded so an audit without a model says so.
- Inspect workspace: filters (page, device, kind, search), zoom viewer 0.15–6× with fit/1:1, section overlays with confidence, isolate mode, manual region cropping, format conversion, save-with-consent, filmstrip and grid modes.
- Pixel comparison: heatmap, overlay and side-by-side artefacts, mask regions for dynamic content, dimension-mismatch reporting, tolerance disclosure, and 80px vertical band analysis for layout-shift localisation.
- Findings review workflow (open/accepted/rejected/dismissed/revisited) with bulk actions and counts by priority, category and status.
- Usage and quota transparency at `/settings/usage`; deployment truth at `/settings`.

---

## Phase 4 — Redesign lab

✅ Done.

- Isolated variations rendered from the stored HTML snapshot with generated CSS overrides — the live site is never contacted.
- 10 style operations, schema-validated (colours parsed, fonts allowlisted, numeric ranges, free-text CSS structurally checked against injection); 4 control operations refused on the style path with an accurate reason.
- Ordered history with `undoPointer`: undo, redo, restore-to-revision; applying after an undo discards the redo branch (documented and tested).
- Design tokens derived from applied operations; CSS endpoint serving exactly what the preview injects.
- Rule-based directions derived from the measured profile (contrast-corrected, type scale normalised, spacing system, calm premium, dark editorial when the background is light) — labelled rule-based, never AI. Every generated operation is validated, and rejections are collected and logged rather than swallowed.
- Before/after compare slider (pointer + keyboard), zoom mode, device selection, preview re-render on demand.
- **Stale-render protection**: a preview job re-reads the variation before writing back, so an edit made during a render is never rolled back and a stale render is never presented as current.
- Fidelity statement rendered in the lab and included in exports.

---

## Phase 5 — AI assistant

⚠️ Implemented, not exercised against a live provider.

- Provider-agnostic gateway (any OpenAI-compatible endpoint), capability-based routing across `vision`/`text`/`structured`/`specialised`, per-provider circuit breaker, retries, timeouts, `AiUnavailableError` mapped to `503` with `code: "ai-unavailable"`.
- Context assembly: project, page, measured profile, detected sections with confidence, selected section, open findings, device preset (with its emulation note), active variation with its operations, tokens and CSS so far.
- Structured operation output validated by the same schema as manual edits; rejections returned with reasons.
- 64 internal skills with limitations recorded; keyword/task routing; capped prompt block. External skills gated behind an inspection record and never merged into system instructions.
- Deterministic fallback parser covering colour, typography, size, whitespace, header height (both word orders), radius, premium/dark briefs, container width, alignment and undo/redo — with a clarification listing what it supports when it cannot map an instruction. Every emitted operation is test-verified against the schema.
- Per-call usage rows with tokens and estimated cost; engine disclosure in every reply and in message metadata.

**Not done**: a live provider has never been configured in this environment, so the model path is covered by schema-validation tests and a smoke step that reports `SKIP` with the reason. No token budget gate, no response caching, no model evaluation harness (AI-ORCHESTRATION.md §14).

---

## Phase 6 — Exports and handoff

✅ Done.

- Markdown handoff, JSON design tokens, CSS variables + variation overrides, PDF report (pdfkit), image exports (PNG/JPEG/WebP/AVIF, single or a ZIP set), and a ZIP coding-agent handoff.
- ZIP contents: README with the target agent's guidance and ground rules, DESIGN-SPEC, IMPLEMENTATION, RESPONSIVE-SPEC, VALIDATION, DESIGN-TOKENS.json, CHANGES.json (validated operations + CSS), variation CSS, and a SCREENSHOTS directory with an index.
- Agent-specific briefs for generic, OpenCode, Codex CLI and Claude Code.
- Background generation as `export-generation` jobs; `pending → ready | failed` with the verbatim error; TTL of 72h; `409` while pending, `410 Gone` after expiry.
- Exports never assert repository paths and never claim to have modified or deployed anything — tested by asserting the ground-rule text in the archive.

---

## Phase 7 — Production readiness

⚠️ Partial — written, not deployed.

Done:

- Postgres schema: 20 tables, RLS with `using` **and** `with check` on every table, check constraints mirroring the code's unions, 20+ indexes matched to real query shapes, `set_updated_at()` trigger, `purge_expired_screenshots()`.
- Idempotent migration runner with two paths (Management API, `psql`), a `schema_migrations` ledger, `--status`/`--file`/`--force`, and a clear refusal when no target is configured.
- Auth: Supabase-first via `@supabase/ssr` (sign-in, sign-up, verification callback with same-origin-only redirects, request-proxy session refresh) and a local HMAC-cookie mode refused in production unless explicitly enabled.
- ~~Docker~~ **Removed by product decision**: no container images are maintained; the worker runs as plain Node anywhere Node 20+ and Chromium's libraries exist (DEPLOYMENT.md §4: the GitHub-Actions worker workflow or a systemd VM).
- CI: quality (lint, types, audit) → tests + build → **real-Chromium browser job** that boots the app and runs the smoke test → container image builds with a readiness check.
- Observability: `/api/health` with per-dependency timings, `/api/ready`, `x-request-id`, audit-log rows for every mutation, structured logs.
- End-to-end smoke script that reports PASS/FAIL/SKIP with reasons and exits non-zero on failure.
- 14 engineering documents, rendered in-app at `/docs`.

Not done:

- ✅ **Supabase Postgres attached and migrated** — project `veyra` (`pczlchgagtyijadpbzqt`, `eu-west-2`, free): `0001_init.sql` + `0002_cascade_integrity.sql` + `0003_storage_bucket.sql` applied and verified by SQL; the deployment reports `backend=postgres supabase-configured`.
- ✅ **Object storage attached** — private Supabase Storage bucket `veyra-artefacts`; `storage.ts` selects it when `SUPABASE_STORAGE_BUCKET` is set, so artefacts are durable and shared across instances instead of per-instance `/tmp`. `/api/health` runs a write→read→verify→delete probe; verified live.
- ✅ **CI runs green** — all five jobs, including the real-Chromium e2e capture pipeline on a free GitHub-hosted runner. The workflow had never parsed before; fixing it exposed and fixed four CI bugs and one real capture bug (extraction scripts never invoked).
- ⚠️ **Web tier deployed** — https://veyra-theta-gray.vercel.app (Vercel project `veyra`, production, from `main`). Data and artefacts are durable; **no browser can run on a serverless host**, so captures need a worker beside it.
- ⚠️ **No hosted worker yet** — the free, no-Docker path is now wired (`.github/workflows/worker.yml`, dispatch-triggered, bounded by `WORKER_MAX_RUNTIME_MS`), but it has not been executed against the live database; the `SESSION_SECRET` secret plus a dispatch run are the remaining steps.
- ⚠️ Redis/BullMQ integration is configuration-ready; the durable-queue path currently exercised is the in-process one plus the `jobs` table.

---

## Next up

In the order that unblocks the most:

1. ~~**Attach a database and migrate.**~~ **Done for Postgres/Supabase** — project created, both migrations applied and verified, deployment reporting `backend=postgres`, and `tests/store-postgres.it.test.ts` added as the adapter's live conformance suite. What remains: run that suite in CI by adding the two repository secrets (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`), and exercise an authenticated write against the deployment. A `DATABASE_URL`/`psql` path exists in `scripts/migrate.ts` for non-Supabase Postgres but has not been exercised.
2. **Run the worker, then verify the web tier.** Add the `SESSION_SECRET` repository secret and `gh workflow run worker.yml` — or a small VM with the systemd unit (DEPLOYMENT.md §4.2). Then `npm run smoke -- --base <url>` as the acceptance gate.
3. **Configure one AI provider** and re-run the smoke test to exercise the model path end to end; capture the disclosure strings in a test fixture.
4. **Redis-backed queue and rate limits.** Replace the in-process window counters with shared ones, and add a stale-`processing` job reaper (SCALING.md §9, §14).
5. ~~**Supabase Storage adapter**~~ **Done** — `storage.ts` selects a private Supabase Storage bucket (`veyra-artefacts`) when `SUPABASE_STORAGE_BUCKET` is set: the same five functions, plus recursive batched prefix delete, a write→read→verify probe on `/api/health`, and the live suite `tests/storage-remote.it.test.ts`. Artefacts are now durable and shared across instances; `host.ephemeralArtefacts` is `false` when the bucket is configured.
6. **Firefox and WebKit** via the Playwright worker image, following BROWSER-ENGINE.md §12, with a cross-engine smoke comparison.
7. ~~**Per-user AI budget gate**~~ **Done** — `runAi` refuses with `daily token budget exhausted` (reason surfaced as `ai-unavailable` + detail) when the owner's `usage_events` tokens today reach `AI_DAILY_TOKEN_BUDGET` (default 500,000, 0 disables); opt-in response caching for audit narratives (`cache: true`, hash-keyed by prompts + image bytes + sampling, TTL and size bounded, hits disclosed via `cached: true` and record no usage) — `tests/ai.test.ts`.
8. ~~**Stale-`processing` job reaper**~~ **Done** — `reapStaleJobs()` re-queues jobs stuck in `processing` past `JOB_STALE_MS` (default 15 min), dead-letters them when the attempt budget is exhausted, runs in worker maintenance and on `POST /api/admin/maintenance` — `tests/queue.test.ts`.
9. ~~**Plan profiles**~~ **Done** — `src/lib/plans.ts` resolves a deployment's quota posture (`VEYRA_PLAN` env > auth-mode default): `self-hosted` (uncapped, the single-operator default), `managed` (bounded free tier), `team` (resolves to managed). Scanner caps, TTLs and the AI budget read the plan with per-variable env overrides; the active plan is reported by `/api/meta`, `/api/usage` and the settings pages. Full device matrix (13 presets) is the default scan configuration — `tests/plans.test.ts`.

---

## Backlog

Unscheduled, roughly ordered by value:

- Scheduled re-scans and diff-over-time ("what changed since last Tuesday").
- Stitched multi-pass capture for pages taller than the renderer's texture limit.
- Component-level visual regression for Veyra's own UI (Playwright + committed baselines).
- Teams/organisations: shared projects, roles, and RLS policies for group ownership.
- Component library detection (repeated card/nav/hero patterns across pages) and per-component token extraction.
- Lighthouse-style performance signals alongside the design audit, with the same evidence discipline.
- Figma export of measured tokens.
- Annotation layer: markup on a capture that becomes a finding or an operation.
- Coverage threshold gate in CI, and mutation testing on `operations.ts`/`ssrf.ts`.
- SBOM generation and container image scanning (Trivy/Grype) in CI.
- OpenAPI document generated from the route handlers.
- i18n for the workspace shell.

---

## Not planned

Deliberate exclusions, so their absence is not read as an oversight:

- **Deploying or committing redesigned code.** Veyra produces a handoff; it does not touch your repository or hosting.
- **Authenticated crawling / credential vaulting.** Capturing behind a login means holding someone's secrets.
- **Bypassing consent banners, paywalls or bot protection.**
- **Scanning private networks or internal hosts.** The SSRF policy is a product position, not a configurable annoyance; `VEYRA_ALLOW_LOCALHOST` exists for development fixtures only.
- **Unlimited free scanning.** Ceilings are enforced and reported; "unlimited" would be a lie at these costs.
- **A model that emits arbitrary CSS or JavaScript.** The closed operation vocabulary is the safety property.
- **Mobile-app or native-platform inspection.**

---

## Blockers

Recorded with their exact cause, because each one shapes what is verifiable today.

| Blocker                              | Cause                                                                                                                    | Effect                                                                                                                                                                                                      | Path forward                                                                                                                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **No hosted browser worker**         | A serverless host cannot run a browser, and no always-on worker is deployed beside the web tier.                         | The deployment can do everything except capture; scans queue in the `jobs` table but nothing drains them there.                                                                                             | Run `workers/browser-worker.ts` on a free GitHub-Actions runner (public repo, `workflow_dispatch`/cron) or any container/VM with a volume — see DEPLOYMENT.md §4 and the worker runbook. Chromium is proven to launch on a free runner by the CI `browser` job. |
| **Playwright browser downloads**     | `cdn.playwright.dev` is unreachable from this sandbox (egress is limited to a short allowlist).                          | Firefox and WebKit are unavailable; multi-engine comparison compares Chromium against Chromium.                                                                                                             | Install Playwright browsers in the worker image (network access at build time), then follow BROWSER-ENGINE.md §12.                                                                                                                                              |
| **No AI provider key**               | No API key is present in this environment.                                                                               | The model path (narrative, structured operations, vision critique) is implemented and schema-tested but never executed against a live provider; the assistant runs on the deterministic parser and says so. | Set `VEYRA_AI_PROVIDERS` or `OPENAI_COMPATIBLE_*`, then re-run `npm run smoke`.                                                                                                                                                                                 |
| **CI secrets are not writable here** | The GitHub token in this environment cannot write Actions secrets (`HTTP 403: Resource not accessible by integration`).  | The `postgres` and `storage` CI jobs self-skip their live suites; the adapters are proven on the deployment and locally, but not yet in CI.                                                                 | An admin adds `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_STORAGE_BUCKET` under repo Settings → Secrets and variables → Actions.                                                                                                      |
| **Chromium TLS in the dev sandbox**  | The sandbox lacks real NSS/NSPR, so development used stub objects at `LD_LIBRARY_PATH=/tmp/stublibs` to launch Chromium. | Local HTTPS captures fail in that sandbox; local fixture captures over HTTP work. CI runs the real browser on a GitHub runner instead.                                                                      | Container images install the genuine libraries, so this does not affect a deployed worker. Never ship the stubs.                                                                                                                                                |
