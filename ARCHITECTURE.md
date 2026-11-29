# Architecture

How Veyra is put together, why each boundary exists, and what the trade-offs are.

- [1. Principles](#1-principles)
- [2. System context](#2-system-context)
- [3. Runtime topology](#3-runtime-topology)
- [4. Module map](#4-module-map)
- [5. Data flow: a scan end to end](#5-data-flow-a-scan-end-to-end)
- [6. Data flow: a redesign](#6-data-flow-a-redesign)
- [7. The Store boundary](#7-the-store-boundary)
- [8. The queue boundary](#8-the-queue-boundary)
- [9. Frontend architecture](#9-frontend-architecture)
- [10. Cross-cutting concerns](#10-cross-cutting-concerns)
- [11. Decisions and trade-offs](#11-decisions-and-trade-offs)
- [12. What is deliberately not here](#12-what-is-deliberately-not-here)

---

## 1. Principles

1. **Measure, then opine.** Findings come from captured values. Where a judgement is involved it is labelled `estimated`, never presented as a measurement.
2. **Never simulate.** If a browser cannot launch, the capture fails and the failure is recorded. If no model is configured, the assistant says it is using a deterministic parser. There are no canned screenshots, no fabricated audits, no placeholder exports.
3. **Isolate the subject.** Veyra reads websites; it never writes to them. Redesign previews render a stored HTML snapshot in a separate Chromium page.
4. **One job contract.** The in-process queue and the standalone worker execute the same `executeJob(job)` function with the same statuses, retries and idempotency keys. Switching topology is a deployment change, not a code change.
5. **Ownership is server-side truth.** A client-supplied owner id is never trusted; every route resolves the identity from the session and scopes the query.
6. **Honest failure surfaces.** Errors carry the real reason (SSRF policy, robots.txt, engine unavailable, stale snapshot, schema rejection) all the way to the UI.

---

## 2. System context

```
                    ┌───────────────────────────────────────────┐
   Operator ───────▶│  Veyra (Next.js app + worker)             │
                    │                                           │
   Target site ◀────│  read-only HTTP(S) fetch + browser render │
   (public web)     │                                           │
                    │  ┌─────────────┐   ┌───────────────────┐  │
                    │  │ Postgres    │   │ Object storage    │  │
                    │  │ (or JSON    │   │ (local FS or      │  │
                    │  │  file store)│   │  bucket adapter)  │  │
                    │  └─────────────┘   └───────────────────┘  │
                    │  ┌─────────────┐   ┌───────────────────┐  │
                    │  │ Redis       │   │ AI provider(s)    │  │
                    │  │ (optional)  │   │ (optional)        │  │
                    │  └─────────────┘   └───────────────────┘  │
                    └───────────────────────────────────────────┘
```

Actors and trust levels:

| Actor                     | Trust         | Notes                                                                             |
| ------------------------- | ------------- | --------------------------------------------------------------------------------- |
| Operator (signed-in user) | Authenticated | Owns projects; all reads/writes scoped to them                                    |
| Anonymous visitor         | Untrusted     | Marketing pages and `/docs` only                                                  |
| Target website            | **Hostile**   | Its HTML, headers, redirects and DNS answers are untrusted input                  |
| AI provider response      | **Untrusted** | Schema-validated before it can affect a variation                                 |
| External skill content    | **Untrusted** | Never merged into system instructions; registration requires an inspection record |

---

## 3. Runtime topology

**Development / single container** — one Node process runs the web tier and drains jobs in-process (`src/lib/queue.ts`). Concurrency is bounded by `WORKER_CONCURRENCY` (default 2).

**Production** — three tiers:

```
        ┌────────────┐      ┌──────────────────────┐      ┌──────────────┐
LB ───▶ │ web (N)    │─────▶│ Postgres / Supabase  │◀─────│ worker (M)   │
        │ Next.js    │      │ + RLS                │      │ browsers     │
        └─────┬──────┘      └──────────────────────┘      └──────┬───────┘
              │             ┌──────────────────────┐             │
              └────────────▶│ Redis (BullMQ)       │◀────────────┘
                            └──────────────────────┘
                            ┌──────────────────────┐
                            │ Object storage       │  captures · previews · exports
                            └──────────────────────┘
```

Why split the worker out:

- A full-page render at 1920px with a settle delay routinely takes seconds and 300–800 MB. Keeping it off the web tier prevents head-of-line blocking of API requests.
- Web and worker scale on different signals (RPS vs. queue depth).
- The browser sandbox can be given its own resource limits, seccomp profile and egress rules.

The web tier still executes jobs when no worker is present — that is the in-process mode, and it is the same code path, so behaviour does not diverge between topologies.

---

## 4. Module map

`src/lib/` holds all domain logic. No module imports React; API routes and components are thin adapters over these functions.

| Module                                     | Responsibility                                                                       | Depends on                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------ |
| `types.ts`                                 | Every domain type and union (`ScanStatus`, `ScreenshotKind`, `Priority`, …)          | —                              |
| `logger.ts`                                | Structured JSON logs, level threshold, secret redaction                              | —                              |
| `url-utils.ts`                             | URL normalisation, same-origin, link/sitemap/robots parsing, exclusions              | —                              |
| `ssrf.ts`                                  | IP-range policy (IPv4 + IPv6 incl. mapped/6to4/Teredo/NAT64), DNS check, `safeFetch` | `logger`                       |
| `devices.ts`                               | 13 device presets, browser profiles, default scan config                             | `types`                        |
| `store.ts`                                 | `Store` interface + `postgresStore()` + `fileStore()`; `getStore()` selects by env   | `supabase/*`                   |
| `storage.ts`                               | Object put/get/delete confined to a root; checksums; prefix delete                   | —                              |
| `queue.ts`                                 | Enqueue with idempotency, concurrency gate, retry with backoff, dead-letter          | `store`, `scanner` (lazy)      |
| `browser.ts`                               | Chromium lifecycle, `probeEngines`, `capturePage`, `renderPreview`                   | `devices`, `ssrf`, `logger`    |
| `discovery.ts`                             | Crawl planning: robots, sitemap, links, depth/page limits                            | `url-utils`, `ssrf`            |
| `analysis.ts`                              | Colour parsing, WCAG contrast, deterministic audit over a profile                    | `store`, `types`               |
| `operations.ts`                            | 14 operation types, validator, CSS generation                                        | `analysis` (colour parsing)    |
| `image.ts`                                 | sharp inspect/convert/thumbnail/crop/compare/diff-bands                              | `logger`                       |
| `ai.ts`                                    | Provider parsing, per-task routing, circuit breaker, structured output, usage        | `logger`, `store`              |
| `scanner.ts`                               | Orchestration: `startScan` + `executeJob` for 8 job types                            | most of the above              |
| `redesign.ts`                              | Variations, validated operations, revisions, rule-based directions, CSS              | `store`, `operations`, `queue` |
| `skills.ts`                                | 64 internal skills + gated external registration + prompt block                      | `types`                        |
| `assistant.ts`                             | Conversation turn: context assembly, model call or local parser                      | `ai`, `skills`, `redesign`     |
| `exports.ts`                               | Markdown/JSON/CSS/PDF/ZIP builders and image exports                                 | `store`, `storage`, `image`    |
| `auth.ts`                                  | Supabase-first session resolution; local HMAC cookie fallback                        | `supabase/server`              |
| `api.ts`                                   | Response helpers, auth gate, body limits, rate limits, audit writes                  | `auth`, `store`, `logger`      |
| `markdown.ts`                              | Dependency-free escaping MD→HTML renderer + TOC extraction                           | —                              |
| `docs.ts`                                  | Allowlisted reader for the 14 repository documents                                   | —                              |
| `supabase/server.ts`, `supabase/client.ts` | Cookie-bound server client, service-role config, browser client                      | `@supabase/ssr`                |

Dependency rules that are enforced by review:

- `lib/*` never imports from `app/` or `components/`.
- `queue.ts` imports `scanner.ts` lazily inside `runJob` to avoid a cycle (`scanner` → `queue`).
- Components never construct SQL or touch the filesystem; they call routes.

---

## 5. Data flow: a scan end to end

```
POST /api/projects/{id}/scans {url, config}
  │  requireUserOr401 → ownership of the project
  │  validateScanUrl → assertUrlSafe (scheme, port, DNS, IP policy)
  │  mergeConfig (clamps pages/depth/devices/engines; drops unknown presets)
  │  backpressure: active scans per user ≤ MAX_ACTIVE_SCANS_PER_USER
  ▼
scan row (status: queued) + job scan-discovery (idempotency key scan-discovery:{scanId})
  │
  ▼ runDiscovery
  robots.txt → disallow list        sitemap.xml (+ indexes) → URLs
  browser or safeFetch on the seed → same-origin links, depth ≤ maxDepth
  exclusions + looksLikePage + SSRF re-check per URL
  │  page rows (discovered | blocked | skipped) with the reason recorded
  │  capture-task rows: pages × devices × engines × captureTypes
  │     (bounded by MAX_CAPTURES_PER_SCAN; overflow sets limitReached)
  ▼
job page-capture per task (idempotency key page-capture:{taskId})
  │  launch/reuse Chromium → new incognito context per capture
  │  re-validate the URL immediately before navigation (defeats rebinding)
  │  readiness strategy + settle delay → screenshot bytes
  │  sharp: thumbnail, dimensions, checksum
  │  store object → screenshot row (temporary, expiresAt = now + TTL)
  │  task captured | failed (error recorded verbatim)
  ▼
job section-extraction (per captured page)
  │  in-page evaluation over the rendered DOM
  │  sections with bounding boxes + confidence
  │  design profile: typography, colours, spacing, layout, accessibility
  │  HTML snapshot saved (the input for isolated previews)
  ▼
job ai-analysis
  │  deterministic audit from the profile (always)
  │  optional AI narrative + prioritisation (only when a provider is configured)
  │  recommendation rows with evidence, priority, confidenceBasis
  ▼
scan status: completed (or failed with errorSummary; notes record every ceiling hit)
```

Progress counters are updated as tasks finish, so the UI polls `GET /api/scans/{id}` and shows `discovered / queued / captured / failed / blocked / skipped / total`. `limitReached` and `notes` make a partial scan visibly partial.

---

## 6. Data flow: a redesign

```
POST /api/projects/{id}/variations {pageId, name, direction, rationale}
  │  requires an HTML snapshot for the page — otherwise a clear error
  ▼
variation row (revision 0, undoPointer 0, status draft)

POST /api/variations/{id}/operations {operations[], devicePreset, render}
  │  validateOperation per entry:
  │    · operation must be one of the 14 types
  │    · target must match a conservative selector pattern
  │    · colours must parse (hex / rgb / hsl / named / keyword)
  │    · free-text CSS values rejected if they contain ; { } < > comments @-rules
  │    · numeric ranges enforced (radius, container width, weight, lineHeight, columns)
  │  applying after an undo discards the redo branch (explicit, logged)
  │  operation row with operationOrder = undoPointer + 1
  │  design tokens recomputed from the applied operation list
  ▼
job design-preview
  │  renderPreview(html snapshot, generated CSS, device preset)
  │  Chromium renders the snapshot in isolation — the live site is never touched
  │  re-reads the variation before writing back: if the user edited it during the
  │  render, the artefact is kept but NOT marked as the current state (no lost update)
  ▼
preview screenshot row (kind: preview, metadata.variationId, revision)
```

History operations (`undo`, `redo`, `restore` to an order) move `undoPointer`; `variationCss()` derives CSS from the operations at or below the pointer, so the preview, the CSS endpoint and the export always agree.

The assistant produces exactly the same validated operations — either from a model (structured JSON, schema-checked) or from `parseInstructionLocally` — so there is one path into a variation, never two.

---

## 7. The Store boundary

`Store` is the only persistence interface. Two implementations:

- `postgresStore()` — Supabase service-role client, camelCase↔snake_case mapping, JSONB columns for nested shapes (`config`, `progress`, `boundingBox`, `metadata`, `payload`, …).
- `fileStore()` — a single JSON document at `VEYRA_DATA_FILE` (default `.data/veyra.json`) with an in-memory cache, serialised write chain and atomic write-then-rename.

`getStore()` picks by `supabaseConfigured()`. Consequences of the design:

- Every route and lib module is backend-agnostic; switching to Postgres is a config change.
- RLS in Postgres protects direct client access; the service role bypasses it, so **the application must still scope every query by owner** — and it does, in both backends.
- The file store keeps the same ownership discipline (filters by `ownerId`) so behaviour is identical in development.
- Known constraint: the file store is single-writer. It is a development backend, not a multi-replica production store; `SCALING.md` says so.

---

## 8. The queue boundary

`enqueueJob({type, ownerId, projectId, payload, priority, maxAttempts, idempotencyKey})` writes a `jobs` row and starts execution.

- **Idempotency** — the key is unique in the schema. A duplicate enqueue returns the in-flight or completed job instead of creating a twin; a `failed`/`dead` job with the same key is re-queued (attempts reset) rather than violating the constraint.
- **Retries** — exponential backoff `min(30s, 1s·2^attempts)` plus jitter; after `maxAttempts` the job goes to `dead` with the last error recorded.
- **Concurrency** — a gate limits simultaneous executions per process; the standalone worker adds claiming (a job is set to `processing` before execution) so replicas do not double-run.
- **Statuses** — `queued | processing | completed | failed | dead`, matching the DB check constraint.
- **Redis** — when `REDIS_URL` is set, `queueStats()` reports it and the deployment can run BullMQ-backed workers; the job contract and `executeJob` dispatch are unchanged.

The honest caveat, repeated in `SCALING.md`: without Redis the in-process queue does not survive a restart. Jobs are durable as rows, and the worker re-polls `queued` rows on boot, but an in-flight execution is lost with the process.

---

## 9. Frontend architecture

- **Route groups**: `(public)` for the marketing site, login and `/docs`; `(app)` for authenticated workspaces with `AppNav` and a server-resolved session.
- **Server components** do the data fetching and pass plain serialisable entities to client components. Ownership is verified during that fetch, so a foreign project id renders `notFound()`.
- **Client components** own interaction state: polling a running scan, filters, viewer zoom, compare slider, operation editor, chat. They call the same API routes a third-party client would.
- **UI kit** (`components/ui.tsx`) is dependency-free: buttons, fields, panels, stats, tabs, dialog, toast, confirm, status pills, priority badges, formatters. `icons.tsx` is inline SVG — no icon package, which keeps the CSP free of third-party origins.
- **Fonts** are self-hosted `@fontsource-variable` packages (Inter, Manrope, JetBrains Mono) because the CSP forbids external font CDNs.
- **Styling** is Tailwind plus CSS custom properties for the token surface, so dark/light themes and the documented spacing scale come from variables rather than duplicated utility values.
- **Accessibility**: tablist/aria-controls on tabs, labelled controls, focus rings, keyboard-operable compare slider, `aria-pressed` on toggles, `prefers-reduced-motion` handling.

---

## 10. Cross-cutting concerns

**AuthN/AuthZ.** `getSessionUser()` resolves Supabase sessions first (cookie-bound client, refreshed by the request proxy) and falls back to the local HMAC cookie. `requireUserOr401()` gates routes; ownership is then checked against the resource. Local mode is refused in production unless `VEYRA_ALLOW_LOCAL_AUTH=1`.

**Rate limiting.** Sliding-window counters per identity+action in `api.ts` (`guardRate`), e.g. 20 project creations/min, 20 assistant turns/min, 8 local sign-in attempts/min. Redis-backed limiting is the documented next step for multi-replica deployments.

**Validation.** Body size is capped before parsing; JSON parse failures return `400` with a reason; every domain union is checked at the boundary (`ScanConfig` clamping, operation schema, export type allowlist, format allowlist, scope allowlist for docs).

**Observability.** One JSON logger with redaction, `x-request-id` set by the request proxy and echoed on responses, `/api/health` with per-dependency checks and timings, `/api/ready` for orchestrators, audit-log rows for every mutating action.

**Retention.** Captures are temporary with an `expiresAt`; `purgeTemporaryAssets()` deletes the objects and the rows; saving is an explicit user action that copies the object to a permanent key and clears the TTL.

---

## 11. Decisions and trade-offs

| Decision                                                 | Why                                                        | Cost                                                                               |
| -------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Next.js route handlers instead of a separate API service | One deployable, shared types, free-first hosting           | Long browser work must be pushed to jobs; `maxDuration` set per route              |
| `puppeteer-core` + `@sparticuz/chromium`                 | Proven to launch in restricted environments; small install | Firefox/WebKit need the Playwright worker image, so multi-engine capture is opt-in |
| Store interface with two backends                        | Runs with zero infrastructure; switches to Postgres by env | Two implementations to keep in sync; the file store is single-writer               |
| Deterministic analysis as the primary engine             | Findings are reproducible, testable and free               | Subjective design critique needs a model to reach its full depth                   |
| Schema-validated operations only                         | A model can never inject arbitrary CSS/JS into a preview   | Some legitimate requests must be refused with an explanation                       |
| Snapshot-based previews                                  | Isolation from the live site; no credentials needed        | Scripts, auth-gated content and live data are not reproduced — stated in the UI    |
| Self-hosted fonts + strict CSP                           | No third-party origins, no leakage of operator IPs         | No CDN font caching; bundle carries the variable fonts                             |
| In-app docs rendered from the repo                       | One source of truth; the app documents itself              | A missing document renders an honest "not written yet" page                        |

---

## 12. What is deliberately not here

- **No deployment of redesigned code.** Veyra produces a handoff; it does not commit, push or deploy.
- **No credential injection or authenticated crawling.** Capturing behind a login would mean holding someone's secrets and is out of scope.
- **No synthetic monitoring or scheduled re-scans** (roadmap item).
- **No multi-tenant organisation model.** Ownership is per user; teams are a roadmap item.
- **No client-side image processing.** All pixel work happens server-side so the evidence is reproducible and auditable.
