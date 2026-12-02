# Changelog

All notable changes to Veyra. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the project uses semantic versions.

Entries record what changed **and** what is still not true, because a changelog that only lists successes is marketing.

---

## [Unreleased]

### Added

- **Veyra AI (built-in) — a keyless engine every user can toggle on.** A rules-based question engine that answers from the user's own measured data only (scan progress, discovered pages, open findings): it never invents numbers or scores, never emits design operations, and always labels itself `Veyra AI (built-in)`. On by default, switchable per user on the Settings page (new migration `0005_user_preferences.sql`, RLS owner-only; store methods `getUserPreferences`/`saveUserPreferences` in both backends). Assistant routing becomes model → built-in engine → deterministic parser, and `/api/ai/status` reports the mode. `tests/veyra-ai.test.ts` covers preferences, guardrails, intents and assistant integration.
- **Scan progress ETA.** While a scan runs, the header shows a plain-language finish estimate (`about 4 min left`) computed from the measured capture rate, and the capture bar is labelled honestly while discovery is still running (`Finding pages — captures have not started yet`) instead of sitting at 0%.

### Fixed

- **Worker could not see the queue it was draining.** The `jobs` table is protected by row level security, so any key that is not the real `service_role` secret returns *empty* query results with no error — the GitHub Actions worker polled an invisible queue at 1.5 s intervals for minutes while queued jobs sat in the same table (observed live: 11 minutes of heartbeats, `running: 0`, jobs never claimed, `attempts` never incremented). The worker now runs a boot-time visibility probe that compares the real queued-row count against what the store can see and fails loudly with the exact fix (copy the `service_role` secret from the Supabase dashboard into the repository secret), and re-queues stale `processing` jobs at startup so jobs orphaned by a cancelled run recover in seconds instead of after the 30-minute maintenance pass.
- **Worker dispatch stampede.** Every active-scan poll nudged a `workflow_dispatch`, so an open scan page queued a new worker run every 2 minutes; pending runs in the concurrency group were cancelled one after another and none drained. The default dispatch cooldown is now 5 minutes (`GITHUB_WORKER_COOLDOWN_MS`), matching the worker's 25-minute drain window — one healthy run covers many nudges.

- **Bring your own key (BYOK) AI providers.** Users paste an API key on the Settings page (OpenAI, Groq, Mistral, DeepSeek, OpenRouter, Together, or any OpenAI-compatible endpoint) and their own key is used first for their requests — routing priority 10, ahead of operator-configured providers; the daily token budget gate applies only to operator-configured providers, while usage rows are still written so BYOK spend stays visible. Keys are encrypted at rest with AES-256-GCM (key derived from `SESSION_SECRET`; storage is refused outright without it), never returned to the browser (masked 4-character hint only), and a user-supplied custom base URL must pass the same SSRF policy as scan targets. New migration `0004_provider_keys.sql` (RLS, owner-scoped, unique per owner/provider/base-URL), `src/lib/byok.ts`, `GET/PUT/DELETE /api/settings/providers`, and the Settings panel. Store methods `listProviderKeys`/`saveProviderKey`/`deleteProviderKey` land in both backends; `tests/byok.test.ts` covers encryption, validation, SSRF refusal, both-backend contract and the routing merge.

- **Per-user daily AI token budget.** `runAi` refuses a request before any provider call when the owner's `usage_events` tokens since 00:00 UTC reach `AI_DAILY_TOKEN_BUDGET` (default 500,000; `0` disables). The refusal is an `AiUnavailableError` with reason `daily token budget exhausted`, so existing route handling surfaces it with the honest cause. Spend is read from the store, so the gate holds across replicas. Store method `sumUsageUnits(ownerId, sinceIso)` added to both backends. `tests/ai.test.ts` covers the window math, the refusal-before-fetch and the disabled gate.
- **Opt-in AI response caching.** Requests with `cache: true` (audit narratives only — never conversational turns) are keyed by SHA-256 of task, prompts, image bytes, schema and sampling settings. A hit returns the original completion with `cached: true`, records no usage row and is bounded by `AI_CACHE_TTL_MS` (1 h) and `AI_CACHE_MAX_ENTRIES` (200). Applied to the audit-narrative call in `scanner.ts`; unchanged re-audits now cost no tokens.
- **Stale-`processing` job reaper.** `reapStaleJobs()` re-queues jobs stuck in `processing` past `JOB_STALE_MS` (default 15 min) — the state a crashed worker leaves behind, invisible to the poll and never retried — and dead-letters them when the attempt budget is already spent. Runs in the worker's maintenance tick and in `POST /api/admin/maintenance` (response now reports `reapedJobs`). Store method `listStaleProcessingJobs(cutoffIso, limit)` added to both backends; `tests/queue.test.ts` covers re-queue with preserved attempts, the fresh-job exemption and the dead-letter path.
- **GitHub-Actions browser worker** (`.github/workflows/worker.yml`) — the free, no-Docker deployment path: dispatch-triggered drain of the capture queue on a GitHub-hosted runner, bounded by `WORKER_MAX_RUNTIME_MS` so the run always terminates gracefully, with a credential check that fails with the exact missing secret and a commented-out cron for when queue volume justifies the minutes. `scripts/probe-engines.ts` (`npm run probe`) is the launch gate.
- `WORKER_MAX_RUNTIME_MS` on the standalone worker: when set, the worker drains and exits gracefully after the budget is spent (scheduled one-shot environments); unset behaviour is unchanged.
- **Browser-worker auto-dispatch: capture from any web host.** With `GITHUB_WORKER_TOKEN` (with `actions:write`) configured, every queued browser job fires a `workflow_dispatch` for `worker.yml` (repo from `GITHUB_WORKER_REPO`, defaulting to the Vercel deployment's own repository; 2-minute cooldown; 5 s timeout; best-effort — a failed dispatch never fails the enqueue). On a host that cannot run a browser, browser jobs (`page-capture`, `design-preview`) are left `queued` for the external worker instead of being attempted and dead-lettered. The queue skip, dispatch helper and cooldown are covered by `tests/worker-dispatch.test.ts` and `tests/queue.test.ts`; `/api/meta`, the dashboard banner and the settings page report the dispatch status.
- **Supabase Storage is now the default object store.** When Supabase service credentials are present, artefacts go to the migration-created `veyra-artefacts` bucket without setting `SUPABASE_STORAGE_BUCKET` (an explicit value overrides; `VEYRA_OBJECT_STORE=local` still forces disk). A Supabase-backed deployment therefore persists captures, previews and exports across instances with zero extra configuration.
- **Plan profiles.** `src/lib/plans.ts` defines the three postures from /pricing as quota profiles — `self-hosted` (all caps 0 = uncapped, AI gate off), `managed` (2 scans / 40 pages / 240 captures / 24 h screenshot TTL / 72 h export TTL / 500 k AI tokens per day) and `team` (roadmap; resolves to managed). Resolution: explicit `VEYRA_PLAN` env wins, else the auth mode decides (no Supabase configured → self-hosted single-operator; Supabase → managed). Scanner caps, screenshot/export TTLs and the AI budget now read the plan; explicit `MAX_*`/`*_TTL_HOURS`/`AI_DAILY_TOKEN_BUDGET` env vars still override individual values. The active plan and its numbers are reported by `/api/meta`, `/api/usage`, the scan form, the dashboard and both settings pages — never hidden. `tests/plans.test.ts` pins resolution, uncapped semantics and `mergeConfig` clamping.

### Fixed

- **Serverless hosts no longer execute jobs in-process — the GitHub Actions worker drains everything.** A serverless function freezes when its response is sent, which silently killed background work twice in production: the `workflow_dispatch` fetch (fire-and-forget) never completed, so captures sat queued with no worker run, and a scan froze in `discovering` mid-fan-out with pages created but capture tasks never enqueued. On a serverless host every job of every type now stays `queued` for the external worker, every enqueue (and every active-scan poll) nudges it via `after()`-wrapped `workflow_dispatch` (cooldown-throttled, post-response so the function stays alive), and the scan-status poll re-queues jobs whose process died mid-run. Long-lived hosts (VM, dev) keep in-process execution.
- **`maxPages: 0` now means "no page cap"** instead of falling back to the 40-page default: on an uncapped plan the scan takes every discoverable page; on a capped plan it resolves to the plan ceiling; a custom positive value is always respected. The scan form gets an explicit "No cap" toggle (on by default on uncapped plans), a live estimate that says "every discoverable page × devices × engines × types" when uncapped, and the scan detail chip reports `no page cap`.
- **Worker credential check could never pass.** The `Check credentials` step in `.github/workflows/worker.yml` read `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` from the environment, but those variables were only injected on the later `Drain the queue` step — so the check saw empty strings on every run and the worker skipped draining even with all repository secrets correctly configured (the workflow had never been dispatched before this was caught live). The secret mapping now sits on the check step itself.

### Changed

- **Full scan is the default.** `DEFAULT_SCAN_CONFIG` now enables all 13 device presets (was 2) and depth 6; the scan form pre-selects the whole device matrix and reports per-plan ceilings. On the managed plan a full-matrix scan still clamps to the plan's capture ceiling with an explanatory note; self-hosted runs uncapped.
- **Eyebrow labels removed** from the marketing `PageHeader` component and every public page that used them.
- Docs and code comments updated for the new worker topology (DEPLOYMENT.md §4 rewritten: Actions worker or systemd VM; BROWSER-ENGINE.md, SCALING.md, README.md, ROADMAP.md, AI-ORCHESTRATION.md §11/§14, TESTING.md test counts 236 passing / 252 total).

### Removed

- **Docker artefacts by product decision**: `Dockerfile`, `Dockerfile.worker`, `docker-compose.yml` and the CI `docker` job. The worker is plain Node (`npm run worker`); a container host still works if you build your own image from the repo. No claim of a container path remains in the docs.

---

## [1.0.0] — 2026-11-28

First complete implementation of the specification: scan → capture → measure → audit → inspect → redesign → export, with the security, testing, deployment and documentation surface around it.

### Added

**Capture pipeline**

- Website discovery from the seed URL, `robots.txt`, XML sitemaps (including sitemap indexes) and same-origin internal links, bounded by max pages (40), max depth (6), exclusion patterns and asset filtering.
- Real Chromium capture via `puppeteer-core` + `@sparticuz/chromium`: 13 device presets across desktop, tablet and mobile with true scale factors, mobile/touch flags and user agents; `full-page` and `viewport` capture types; `domcontentloaded` / `load` / `networkidle2` readiness plus a configurable settle delay and a scroll pass for lazy-loaded content.
- Capture-task expansion (pages × devices × engines × capture types) capped at 240 tasks per scan, with `limitReached` and an explanatory note when a ceiling is hit.
- Section detection with bounding boxes and per-section confidence; measured design profile (typography, palette, spacing, layout, accessibility signals, extracted tokens); HTML snapshot stored for previews.
- **Partial-capture detection** — the document height is measured and compared against the PNG header height, so a truncated render is reported as partial with both numbers rather than presented as complete.
- Per-page recapture endpoint creating real tasks and refusing to exceed the scan's capture ceiling.

**Queue and worker**

- Eight job types (`scan-discovery`, `page-capture`, `section-extraction`, `image-processing`, `visual-comparison`, `ai-analysis`, `design-preview`, `export-generation`) behind one `executeJob` dispatch.
- Priority ordering, concurrency gate, exponential backoff with jitter, `maxAttempts`, dead-lettering with the last error preserved.
- **Enforced idempotency keys** — a duplicate enqueue returns the in-flight or completed job, and re-queues a dead one instead of violating the unique constraint.
- Standalone worker (`workers/browser-worker.ts`) with job claiming, engine probing at boot, heartbeat, scheduled retention purge and a graceful 30 s drain on SIGTERM.
- **Tracked background execution** — every job `enqueueJob` starts, and every retry it schedules, is registered in an in-flight set. `waitForQueueIdle(timeoutMs)` awaits it (returning `false` on timeout instead of hanging) and `queueStats()` reports `inFlight`, so shutdown paths, scripts and tests can drain rather than race live work. `runJob` never rejects: a store failure on the error path is logged, not turned into an unhandled rejection that would take the process down.
- Tunable retry ladder: `QUEUE_RETRY_BASE_MS` (default 1000) and `QUEUE_RETRY_MAX_MS` (default 30000), exponential with jitter scaled to the base.

**Analysis and inspection**

- Full CSS colour parser (hex 3/4/6/8, `rgb()/rgba()`, `hsl()/hsla()`, named colours, keywords) with out-of-range rejection, and WCAG 2.2 contrast ratios.
- Deterministic audit over the measured profile producing findings with evidence, priority, affected devices, confidence, a `measured`/`estimated` basis and an implementation hint; optional AI narrative recorded via `aiEnhanced`/`aiModel`.
- Inspect workspace: filters, zoom viewer (0.15–6×, fit and 1:1), section overlays with confidence, isolate mode, manual region cropping in CSS pixels, format conversion, filmstrip and grid modes.
- Pixel comparison producing heatmap, overlay and side-by-side artefacts, mask regions for dynamic content, dimension-mismatch and tolerance disclosure, plus 80px vertical band analysis for layout-shift localisation.
- Findings review workflow (`open`/`accepted`/`rejected`/`dismissed`/`revisited`) with bulk actions and counts by priority, category and status.

**Redesign lab**

- Isolated variations rendered from the stored HTML snapshot with generated CSS overrides; the live site is never contacted.
- 10 style operations plus 4 control operations, all schema-validated: closed vocabulary, conservative target pattern, parsed colours, font allowlist, numeric ranges, and structural validation of free-text CSS values.
- Ordered history with an undo pointer: undo, redo, restore-to-revision; applying after an undo discards the redo branch.
- Design tokens derived from applied operations; a `text/css` endpoint serving exactly what the preview injects.
- Rule-based directions derived from the measured profile, labelled rule-based and never as AI.
- **Stale-render protection** — a preview job re-reads the variation before writing back, so an edit made during a render is never rolled back and a stale preview is never marked current.
- Before/after compare slider (pointer and keyboard), zoom mode, device selection, on-demand re-render.

**AI orchestration**

- Provider-agnostic gateway for any OpenAI-compatible endpoint; capability-based routing for `vision`/`text`/`structured`/`specialised`; per-provider circuit breaker; retries; timeouts; `AiUnavailableError` surfaced as `503` with `code: "ai-unavailable"`.
- Structured operation output validated by the same schema as manual edits, with rejections returned per operation.
- 64 internal skills (MIT) recording purpose, guidance, keywords, supported tasks, dependencies and limitations; external skills gated behind an inspection record and never merged into system instructions.
- Deterministic fallback parser covering colour, typography, size, whitespace, header height in both word orders, radius, premium/dark briefs, container width, alignment and undo/redo — with a clarification listing supported phrasings when it cannot map an instruction.
- Per-call usage accounting with tokens and estimated cost; engine disclosure in every reply and in message metadata.

**Exports**

- Markdown handoff, JSON design tokens, CSS variables + variation overrides, PDF report, PNG/JPEG/WebP/AVIF images (single or ZIP set), and a ZIP coding-agent handoff with agent-specific briefs for generic, OpenCode, Codex CLI and Claude Code.
- Background generation with `pending → ready | failed`, verbatim failure reasons, 72h TTL, `409` while pending and `410 Gone` after expiry.
- Ground rules embedded in every handoff: the original site was never modified, and no repository paths are asserted.

**API, auth and governance**

- 34 route handlers with a uniform contract: auth gate, server-side ownership resolution, `404` for foreign resources, size-limited JSON parsing, structured errors, audit-log rows for mutations.
- Supabase-first authentication (`@supabase/ssr`) with sign-up, email verification callback (same-origin redirects only), request-proxy session refresh, and a local HMAC-cookie mode refused in production unless `VEYRA_ALLOW_LOCAL_AUTH=1` and requiring `SESSION_SECRET`.
- Rate limits per identity and action, scan backpressure (`429` + `code: "backpressure"`), and resource ceilings on pages, captures, devices, engines, masks, screenshots per export, body size and image dimensions.
- SSRF policy covering IPv4 and IPv6 ranges, IPv4-embedded IPv6 (mapped, 6to4, Teredo, NAT64), cloud-metadata hostnames, internal name suffixes, non-standard ports and embedded credentials, re-validated per redirect hop and immediately before navigation.
- Retention: temporary captures with a 24h TTL purged together with their objects; explicit save consent copying to a permanent prefix; export expiry.

**Persistence**

- `Store` interface with two backends — `postgresStore()` (Supabase service role, snake_case mapping, JSONB columns) and `fileStore()` (atomic write-then-rename, serialised write chain, per-load fresh shape, and every record deep-cloned across the boundary so a caller can never mutate persisted state through a reference it was handed).
- `supabase/migrations/0001_init.sql`: 20 tables, RLS with `using` and `with check` on every table, check constraints mirroring the code's unions, 20+ indexes matched to real query shapes, `set_updated_at()` trigger and `purge_expired_screenshots()`.
- Idempotent migration runner with Management-API and `psql` paths, a `schema_migrations` ledger and `--status`/`--file`/`--force`.
- Object storage confined to its root (absolute paths and traversal rejected), atomic writes, SHA-256 checksums and prefix deletion.

**Interface**

- Public marketing site (landing, features, how-it-works, security, pricing), login, and an authenticated shell with dashboard, projects, project overview, scan, pages, inspect, audit, redesign, exports, settings and usage screens.
- In-app `/docs` rendering these documents from the repository through an allowlist, with a TOC rail, pagination and an honest "not written yet" state for a missing file.
- Dependency-free UI kit (20 pieces), ~40 inline icons, command palette (⌘K), toasts, promise-based confirm dialogs, dark and light themes from complete token sets.
- Self-hosted variable fonts (Inter, Manrope, JetBrains Mono) under a CSP with no third-party origins.

**Live database**

- Supabase project `veyra` (`pczlchgagtyijadpbzqt`, `eu-west-2`, free plan, Postgres 17.12) created and migrated: `0001_init.sql` (20 tables, RLS on all 20, 22 policies, 47 indexes, 3 triggers) plus new `0002_cascade_integrity.sql`.
- `0002_cascade_integrity.sql` fixes a real divergence found while wiring the live database: `screenshots.scan_id`/`page_id`/`capture_task_id` and `jobs.project_id`/`scan_id` had **no foreign keys**, so a project delete left orphan screenshots (each still holding unreachable object bytes) and orphan job rows a worker could claim — while the file backend deleted both. The migration clears existing orphans, then adds `on delete cascade` (screenshots→scans/pages, jobs→projects/scans) and `on delete set null` (screenshots→capture_tasks), so both backends now cascade identically.
- `renderVariationPreview()` wrote `scanId: page?.scanId || ''` and `captureTaskId: ''`. Against Postgres those empty strings are invalid uuids, so **every variation preview would have failed after the PNG was already written to storage**. The page is now required (clear error if it is gone) and `captureTaskId` is `null`; `Screenshot.captureTaskId` is typed `string | null` because previews genuinely have no capture task.
- `pgClient()` is memoised per credential pair. The Postgres adapter called `createClient()` on _every_ query, so a 40-page scan would have built hundreds of throwaway clients; `resetStore()` clears the cache so tests can swap credentials.
- `tests/store-postgres.it.test.ts` (8 tests) runs the adapter against the real database — jsonb round-trips, the `scans.config`→`configuration` rename, `numeric(4,2)` and `timestamptz` casts, the `idempotency_key` unique constraint, queue ordering, cascade delete and owner scoping. It skips without credentials, so `npm test` stays offline; CI runs it in the `postgres` job when the two repository secrets exist.
- CI fixed: a template literal in the `browser` job contained `}:` inside an unquoted YAML scalar, which GitHub reads as a mapping key. **Every CI run since the first commit failed in 0 s with "workflow file issue" and no jobs at all.** The step is now a block scalar using `jq`, plus an explicit assertion that Chromium is launchable.

**Remote object store**

- Object bytes (captures, thumbnails, previews, comparisons, exports) can now go to a **private Supabase Storage bucket** instead of local disk. `storage.ts` selects the backend from the environment: with `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` + `SUPABASE_STORAGE_BUCKET` it uses the bucket; `VEYRA_OBJECT_STORE=local|supabase` forces either. The same five functions (`putObject`/`getObject`/`deleteObject`/`deletePrefix`/`checksum`) serve both, so multi-instance and serverless deployments finally share and persist artefacts — `/api/health` reports `host.ephemeralArtefacts=false` and drops that warning when a bucket is configured.
- `0003_storage_bucket.sql` creates the private bucket `veyra-artefacts` (25 MB object cap, no storage policies — the app uses the service role and every read is ownership-checked in the route, so a publishable key that learned the bucket name still cannot list or download anything).
- `deletePrefix` is implemented properly for both backends: recursive listing + batched `remove()` (1000/call) remotely, and a confined recursive walk locally that never removes the storage root. `/api/health` and `/api/ready` now run a real write→read→verify→delete **probe** (`probeObjectStore()`) so a missing bucket or unwritable disk is reported with the provider's own message rather than surfacing later as a broken capture.
- Two key-safety bugs fixed while wiring this: the local `getObject`/`deleteObject` wrapped key validation inside the same `try` that swallows "not found", so an unsafe key (traversal/absolute) returned `null` silently instead of throwing. Validation now happens first and only a genuine `ENOENT` is swallowed.
- `tests/storage.test.ts` (9 tests) pins the local backend and the contract every caller depends on — key-safety, round-trip, content-type inference, recursive prefix delete, the probe, backend selection. `tests/storage-remote.it.test.ts` (7 tests) runs the same contract against the real bucket and skips without credentials.

**Capture correctness**

- The section-extraction and design-profile scripts were passed to `page.evaluate` as bare `() => {…}` strings. Puppeteer evaluates a string argument as an _expression_, so the function value serialised back as `undefined` and was **never called** — on every real capture `sections` came back empty and `profile` came back `undefined`, which saved a profile with no typography, made the audit throw HTTP 500 and crashed every export on `profile.typography.families`. The screenshot was written before that step, so a capture looked fine while everything downstream of measurement was empty. Both scripts are now invoked as IIFEs, matching the adjacent scroll and document-height evaluates. The unit tests mock the browser, so only the real-Chromium CI job — running for the first time — could catch this.

**Serverless honesty**

- `src/lib/runtime.ts`: host detection (`isVercel()`, `isServerless()`, `writableDir()`), moving the writable default to `/tmp/veyra` where `process.cwd()` is read-only, overridable with `VEYRA_WRITABLE_DIR` or forced with `VEYRA_SERVERLESS=1`.
- `browser.ts` refuses to import an engine on a serverless host and reports the reason through `probeEngines()`, so scans fail fast with a real message instead of importing a browser that can never start.
- `next.config.mjs` excludes `@sparticuz/chromium` (75 MB) and `puppeteer-core` from Vercel function traces; only a 217-byte externals shim remains in the build output.
- `/api/health` and `/api/meta` return a `host` block and a `warnings` array, and the dashboard renders those warnings as alerts — ephemeral persistence is visible in the product, not only in the docs.

**Operations**

- `Dockerfile` (standalone web image, real Chromium libraries, non-root, tini, healthcheck) and `Dockerfile.worker`; `docker-compose.yml` with Postgres, Redis, web and worker plus memory caps.
- `.github/workflows/ci.yml`: quality (lint, types, audit) → tests + build → a real-Chromium job that boots the app and runs the smoke test → container builds with a readiness check.
- `/api/health` with per-dependency checks and timings (including `queue.inFlight`), `/api/ready`, `x-request-id` correlation, structured JSON logs with redaction, and `POST /api/admin/maintenance` gated by token or admin email.
- Migrated to the Next.js 16 request-proxy convention: `src/middleware.ts` → `src/proxy.ts` exporting `proxy` (the `middleware` name is deprecated and warns on every boot). Redirect responses now carry `x-request-id` too, so bounced and unauthenticated requests stay traceable. `Strict-Transport-Security` and the immutable `/_next/static` cache header are production-only — HSTS is meaningless on a plain-HTTP dev server, and overriding Next's own dev cache headers breaks HMR asset reloading.
- `scripts/smoke.ts`: an end-to-end test that serves its own fixture site and reports PASS/FAIL/SKIP with a reason per step.

**Real-browser UI audit**

- `scripts/ui-audit.ts` (`npm run ui-audit -- --base <url>`) drives Veyra's own interface in Chromium and asserts what the API smoke test cannot see: cumulative layout shift under a 0.1 budget at 1440×900 and 390×844, no horizontal overflow, a reserved scrollbar gutter, and the sticky header's geometry **identical** across a theme flip and across opening the mobile menu. It then exercises the controls — hamburger open/lock/Escape/focus-restore, theme flip + persistence + no post-reload desync, the theme bootstrap shipping before the first content element with no inline script, the sign-in submit being active with empty fields and answering a click with a message and focus, arrow-key operable mode tabs, the served `connect-src` allowing Supabase whenever `/api/auth/session` says Supabase auth is configured, and (with `--email`/`--password`) a real sign-in landing on a rendered dashboard.
- Its HTTP-only checks run **before** the browser launches, so a host without Chromium still reports them; anything unrunnable is SKIP with a reason, never a pass, and a check gated behind a failed navigation is still _recorded_ rather than vanishing from the summary.

The audit had to be taught three lessons by its own CI runs. It failed all six handler-dependent checks (theme flip, form submit, invalid email, tab arrow keys) while all twelve checks needing only HTML and CSS passed — the signature of interacting before React hydrated, since `networkidle2` settles before the app is interactive and a click on an unhydrated node is dropped rather than queued. Every interaction now waits for React's own marker on the target element and reports the wait. And its console check only hooked `window.console.error`, so a CSP violation or a 404'd chunk — logged by the browser, not the page — would have reported "clean" while the document sat inert; browser-side console, page-error and failed-request events are now merged in. The third was subtler: the scroll-lock check called `window.scrollBy()` itself and asserted the document could not move, but per CSS Overflow `overflow: hidden` still permits _programmatic_ scrolling — only `clip` forbids it, and `clip` on the root would stop the sticky header sticking (it sits at z-40, above the z-30 menu, visible the whole time). The check now drives a real wheel event and a real PageDown, which is the guarantee the component actually makes and the one a user can break. An audit that asserts more than the product promises fails just as loudly as one that asserts less. CI's `browser` job runs it after the smoke test, and a `workflow_dispatch` input (`ui_audit_url`) runs the same audit against a live deployment, using the optional `UI_AUDIT_EMAIL`/`UI_AUDIT_PASSWORD` secrets for the real sign-in.

**Testing and documentation**

- 242 tests across 18 files (~4 s): operations and CSS injection, CSP construction, the full pipeline (audit → comparison → redesign → exports → retention), image processing, SSRF, auth, URL handling, the assistant parser, markdown escaping, devices and skills, the file store, the object store (local backend), analysis, logging and the queue. Two more files are live integration suites that skip offline (Postgres adapter, Supabase Storage).
- 14 engineering documents: README, ARCHITECTURE, DATABASE, SECURITY, BROWSER-ENGINE, AI-ORCHESTRATION, API, SCALING, DEPLOYMENT, TESTING, DESIGN-SYSTEM, CONTRIBUTING, ROADMAP, CHANGELOG.

### Fixed

Defects found while writing the test suite, each fixed in `src/lib` rather than accommodated in a test (full list with context in TESTING.md §10):

- Public IPv6 addresses were blocked: `isBlockedIp` split on `.` and returned `true` for any IPv6 literal, refusing every IPv6-only host. Now parses IPv6 properly, including IPv4-embedded forms.
- `isSameOrigin` ignored the scheme, so `https://` and `http://` on one host compared equal and a crawl could silently downgrade. Now compares `URL.origin`.
- URLs with embedded credentials passed validation, because `normalizeUrl` stripped `user:pass@` before the check ran. Validation now inspects the raw URL first.
- Contrast analysis never ran on hex colours: `luminance()` parsed only `rgb()`, while profiles store hex, so every contrast check returned `null` and the audit silently lost a real measured finding.
- The file store shared mutable arrays: the empty-database template was a module constant spread into each cache, so rows leaked across resets and data files.
- A background preview render wrote back the variation it had read at start, rolling back `undoPointer`, `revision` and tokens if the operator edited during the render.
- `enqueueJob` stored idempotency keys but never checked them, so a duplicate request hit the unique constraint and surfaced as a 500.
- Rule-based directions emitted `fontWeight: 650`, which the schema rejects, and generation swallowed the rejection.
- Control operations (`undo_change` and friends) reported "must include at least one change" instead of naming the dedicated endpoint.
- `cropRegion` threw `extract_area: bad extract area` on section boxes that overran the capture — a routine case that failed whole extraction jobs. Now clamps, logs the clamp, and rejects zero/non-finite regions with a clear message.
- `partial` was hardcoded `false` while the schema, API and UI all supported it; detection is now real.
- The local parser missed one word order ("make the header taller" produced nothing while "make the navbar shorter" worked).
- The worker wrote a `succeeded` status that the database check constraint (`queued|processing|completed|failed|dead`) would reject.
- `storage.purgeExpired()` was a no-op returning `0`; removed in favour of the real `purgeTemporaryAssets()` plus a working `deletePrefix()`.
- The `screenshots_owner_all` RLS policy carried a second branch comparing `projects.id = scan_id`, which could never match; removed, leaving one correct rule.
- The file store returned its own records by reference, so an asynchronously running job could rewrite a snapshot a request handler had already returned (a re-queued job was observed with `attempts: 1` before the caller read it). Readers and writers now cross a deep-cloning boundary.
- A client component imported the image-format list from `src/lib/image.ts`, pulling `sharp` (and `fs` + `child_process` through `detect-libc`) into the browser bundle. `next dev` tolerated it; `next build` failed with two `Module not found` errors. The vocabulary now lives in `types.ts`, `image.ts` re-exports it for server callers, and CONTRIBUTING.md §4 records the client-safe module rule.
- Runtime-configurable filesystem paths (`VEYRA_DATA_FILE`, `VEYRA_STORAGE_DIR`, the docs root) made Turbopack trace the entire project into the server output — five build warnings and a real deploy-size/source-leak risk. Each call site is now opted out with `/* turbopackIgnore: true */`; `resolveKey()` and the docs allowlist remain the actual guards.
- A `Cache-Control` override for `/_next/static` duplicated what Next.js already sets (`public, max-age=31536000, immutable`) and made Next warn about broken dev behaviour on every `dev` and `build` run. Removed.
- Background jobs were fire-and-forget with no way to await them: test teardown deleted the store out from under a live job (`ENOTEMPTY`), and a failing store write on the retry path became an unhandled rejection. Fixed by the in-flight registry, `waitForQueueIdle()` and a non-throwing `runJob` — the suite went from intermittently red to 12 consecutive clean runs.

Defects found by **using the deployed product** rather than by the test suite — reported as a login that would not submit, navigation controls that appeared dead, and a landing page that "swayed". Each was reproduced, fixed at the source, and given a check that fails if it returns.

- **The entire interface was inert, and had been since the first release.** Next.js App Router inlines its flight data as `<script>` tags in every HTML document, and the CSP said `script-src 'self'` — so the browser refused to execute all of them, React never bootstrapped, and **no control in the application worked**: not the theme toggle, not the hamburger, not the sign-in form, not any workspace action. The page painted perfectly, answered HTTP 200, and produced no error from our own code, which is why five releases of HTTP-level verification — 225 tests, an end-to-end API smoke test, live `/api/health` probes, a green Vercel deployment — all passed over the top of it. It took a real browser to see: `scripts/ui-audit.ts` reported `Executing inline script violates ... script-src 'self'` beside `the landing page becomes interactive — FAIL`. The fix is a **per-request nonce** rather than `'unsafe-inline'`, which would have restored the buttons by deleting the control this product needs (it renders third-party website content). `src/proxy.ts` generates it, publishes it on the request headers where Next's `getScriptNonceFromHeaders` reads it and stamps it onto the scripts it emits, and repeats it on the response header the browser enforces. `'strict-dynamic'` is deliberately absent — it would make the browser ignore `'self'` and block `/theme-init.js` and every bundle. Because a nonce can only be stamped onto a document rendered _for that request_, `src/app/layout.tsx` now sets `export const dynamic = 'force-dynamic'`: without it the six prerendered marketing routes (including `/`) ship build-time HTML with unnonced inline scripts and go inert again, silently, with a green build. Verified both ways locally — prerendered `/` returned 3 inline scripts with no nonce, and after the change all three sampled documents matched header to body exactly. The policy moved into `src/lib/csp.mjs` so `next.config.mjs` and the proxy cannot drift, and `next.config.mjs` now sets `Content-Security-Policy` for `/api/*` only: a browser enforces _every_ policy it receives, so a second nonce-free header on a document would re-block what the first one admitted.
- **Sign-in and sign-up could not reach Supabase at all.** The browser client calls `${NEXT_PUBLIC_SUPABASE_URL}/auth/v1/*` directly, and the CSP was `connect-src 'self'`, so every auth request was blocked before it left the page. The form surfaced a bare network error, which read as a broken button rather than a misconfigured policy. `connect-src` now carries exactly the configured Supabase origin — never a wildcard, origin-only, and closed when the variable is unset or malformed (`buildCsp()` in `src/lib/csp.mjs`, pinned by 17 tests in `tests/csp.test.ts`).
- **The theme button looked dead.** `<html data-theme>` was hardcoded `dark` and `ThemeToggle` read the _stored_ preference, so the two could disagree: the button announced "switch to dark" on an already-dark page and the first click did nothing visible. The painted attribute is now the single source of truth, a mount effect recovers a stored preference the bootstrap missed, and `public/theme-init.js` applies the theme **before first paint** — an external file because `script-src` admits inline scripts by nonce only, and a hand-written bootstrap cannot receive one. `next/script`'s `beforeInteractive` was tried first and emitted only a `<link rel=preload>`, injecting the script at runtime, which is too late to prevent the flash.
- **The page slid sideways and drifted behind the mobile menu.** `<html>` had no `scrollbar-gutter`, so a scrollbar appearing or disappearing shifted the sticky header — and the theme button and hamburger in it — by ~10px; and opening the menu never locked background scroll, so the document drifted underneath the overlay. Now `scrollbar-gutter: stable` plus `scroll-padding-top`, an overflow lock that restores the scroll position on close, `overscroll-contain`, Escape-to-close with focus returned to the disclosure button, and `aria-controls`/`id` wiring the button to the panel it opens. The sticky header is also promoted to its own compositing layer (`translateZ(0)`), which is what stops a `backdrop-filter` bar trembling against scrolling content.
- **The submit control was disabled before anything was typed.** `disabled={busy || !email || !password}` on a form with `noValidate` meant an inert button with no message and no focus target — the control could not explain itself. Validation moved to submit: the button is active except while a request is genuinely in flight, and an empty or malformed field produces a `role="alert"` message (now `id`-linked through `Field` so `aria-describedby` is real) and moves focus to it. The same emptiness-gating was removed from nine more controls across the dashboard, projects, project overview, scan, pages, audit, inspect, redesign and assistant surfaces; where the handler had been silently returning, it now reports the reason.
- **Controls that genuinely cannot act now say why.** Undo/redo with no history, compare with no target, re-capture of a blocked page, save of an already-saved asset, bulk actions on an empty filtered list and crawl depth in single-page mode remain disabled — that is correct — but each carries a `title` naming the precondition instead of looking broken.
- **The sign-in mode switch was not a real tablist.** `role="tab"` with no panel, no `aria-controls`, no `tabIndex` roving and no arrow-key support, so "Create account" was invisible to assistive technology. The form is now the `tabpanel` it controls, and arrow keys move both selection and focus.

### Security

- `cross-spawn` 7.0.6 → 7.1.2 (dev-only, via `eslint`): GHSA-ghv9-86vm-4v8m, a critical command-injection advisory covering 7.0.0–7.0.6 when spawning **Windows batch files**. It surfaced as a CI failure in the `quality` job's `npm audit --audit-level=high` step, not from any change in this release; the package is never shipped and both CI and the deployment run on Linux, so exposure was nil — but a patched version exists, so it was taken rather than waived. One lockfile entry changed.
- **Every document now carries a per-request CSP nonce**, which is what makes the interface executable at all (see Fixed). `script-src` never gains `'unsafe-inline'`, `'unsafe-eval'` or `'strict-dynamic'`; the nonce appears in that one directive and nowhere else; and the policy lives in a single module (`src/lib/csp.mjs`) shared by `next.config.mjs` and `src/proxy.ts` so the two cannot drift.
- `src/proxy.ts` rebuilt the response from the bare request inside Supabase's `setAll` cookie callback, dropping every header the proxy had just set — including the nonce, on exactly the requests where a session cookie was refreshed. That would have been an intermittent inert page: some sessions, some requests, no pattern. It now carries the modified headers.
- CSP `connect-src` now names the configured Supabase origin so browser-side auth can work, and stays `'self'` when it is absent or malformed; `buildCsp()` is exported and unit-tested so the rule cannot regress silently. The policy is baked at **build** time (Next serialises `headers()` into `.next/routes-manifest.json`), so `NEXT_PUBLIC_SUPABASE_URL` must exist in the build environment — DEPLOYMENT.md §6 and SECURITY.md §9.
- CSP with `script-src 'self'`, no third-party origins, HSTS, `nosniff`, referrer and permissions policies, COOP/CORP same-origin.
- Framing locked to `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` in production; relaxed in development only, because the app is routinely viewed through a local proxy or editor preview iframe (documented in SECURITY.md §9).
- Artefact routes serve `private, no-store` with `X-Robots-Tag: noindex, nofollow` and an owner check before the first byte.
- Log redaction by field name and by credential-shaped values; `/settings` renders secrets as `set (redacted)`.
- CSS-injection hardening on free-text operation values (statement separators, block delimiters, comments, `@`-rules, `expression()`, `javascript:`, `data:text/html`, non-http `url()`).
- Markdown renderer escapes by construction and refuses `javascript:`/`data:` link targets.

### Known limitations in this release

Recorded here so the release is not read as more complete than it is:

- **The live adapter suites skip in CI without secrets** — `tests/store-postgres.it.test.ts` and `tests/storage-remote.it.test.ts` need `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (and `SUPABASE_STORAGE_BUCKET` for storage). The GitHub token here cannot write Actions secrets (`HTTP 403`), so the `postgres` and `storage` jobs self-skip with a notice. Both adapters are exercised against the real project on the deployment (read path + storage probe verified live) and locally where credentials exist; an admin adding the three secrets turns the CI suites on.
- **Deployed to Vercel, web tier only** — project `veyra` is live at https://veyra-theta-gray.vercel.app from `main` (production, hobby, `iad1`, Node 26, fluid, 300 s timeout). Projects, scans and findings are durable now — the deployment runs on the Supabase project `veyra` and reports `backend=postgres supabase-configured`. **Artefacts are durable now too** — captures, previews and exports go to the private Supabase Storage bucket `veyra-artefacts`, so `host.ephemeralArtefacts` is `false` and that warning is gone. What remains is capture itself: **no browser can run on a serverless host**, so scans queue in the `jobs` table but nothing drains them there — a hosted worker is still required. `/api/health` and the dashboard say so. CI now parses and runs all five jobs green, including the real-Chromium e2e pipeline.
- **No AI provider is configured** in the development environment, so the model path is schema-tested and smoke-skipped rather than executed; the assistant runs on the deterministic parser and discloses it.
- **No browser launches in the development sandbox** — the `@sparticuz/chromium` binary dies on start (SIGBUS, empty stderr) and Playwright's download host is outside the egress allowlist; real NSS/NSPR libraries are absent and stubbing them does not help. Verified live rather than assumed: a scan of `https://example.com/` ran discovery, queued 4 capture tasks and finished `failed` with `errorSummary: "1 of 1 page(s) failed: https://example.com/ (capture-error)"`. Firefox and WebKit additionally report `available: false` with a reason. This is an environment limit of the dev sandbox, not of the code: the CI `browser` job launches the same `@sparticuz/chromium` on a free GitHub-hosted runner and drives the full capture → measure → audit → export chain green (and is what caught the `page.evaluate` extraction bug above). The published container images install genuine browser libraries (`Dockerfile`, `Dockerfile.worker`).
- **Rate limits and the circuit breaker are per-process** — correct on one replica, `N × limit` on many, until Redis-backed counters land.
- **The in-process queue loses in-flight work on restart** — job rows survive, executions do not.
- **No stale-`processing` job reaper**, no per-user AI budget gate, no stitched capture for very tall pages, no component-level visual regression for Veyra's own UI.

[1.0.0]: https://github.com/founda290/Veryra/releases/tag/v1.0.0
