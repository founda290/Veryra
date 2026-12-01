# Testing

Veyra's test strategy follows one rule: **a test must fail when the product would lie.** Most of the suite therefore asserts measured values, refusal behaviour and honest degradation rather than "it rendered something".

- [1. Suite at a glance](#1-suite-at-a-glance)
- [2. Running the tests](#2-running-the-tests)
- [3. Test pyramid](#3-test-pyramid)
- [4. Unit tests](#4-unit-tests)
- [5. Integration tests](#5-integration-tests)
- [6. Security regression tests](#6-security-regression-tests)
- [7. End-to-end smoke test](#7-end-to-end-smoke-test)
- [8. Browser and visual testing](#8-browser-and-visual-testing)
- [9. What is deliberately not tested](#9-what-is-deliberately-not-tested)
- [10. Bugs the suite has caught](#10-bugs-the-suite-has-caught)
- [11. Conventions](#11-conventions)
- [12. Coverage and gaps](#12-coverage-and-gaps)

---

## 1. Suite at a glance

**18 files · 242 tests · ~4 s** (`npm test`, Node 22, no browser required).

| File                              | Tests | Focus                                                                                                                                                                                                                                                                                                   |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/operations.test.ts`        | 25    | Operation schema, CSS generation, injection hardening                                                                                                                                                                                                                                                   |
| `tests/pipeline.test.ts`          | 20    | Audit → comparison → redesign → export → retention, end to end over the real modules                                                                                                                                                                                                                    |
| `tests/image.test.ts`             | 19    | sharp decode/convert/thumbnail/crop/compare/bands                                                                                                                                                                                                                                                       |
| `tests/ssrf.test.ts`              | 17    | IP-range policy incl. IPv6 and transition mechanisms                                                                                                                                                                                                                                                    |
| `tests/auth.test.ts`              | 15    | Mode selection, HMAC sessions, tampering, production requirements                                                                                                                                                                                                                                       |
| `tests/url-utils.test.ts`         | 15    | Normalisation, discovery parsing, exclusions, scan-URL validation                                                                                                                                                                                                                                       |
| `tests/assistant.test.ts`         | 14    | Deterministic instruction parser                                                                                                                                                                                                                                                                        |
| `tests/markdown.test.ts`          | 14    | Document renderer incl. escaping guarantees                                                                                                                                                                                                                                                             |
| `tests/devices-skills.test.ts`    | 11    | Preset integrity, engine honesty, skill metadata                                                                                                                                                                                                                                                        |
| `tests/store-file.test.ts`        | 12    | Ownership scoping, cascade delete, retention, jobs, snapshot isolation                                                                                                                                                                                                                                  |
| `tests/analysis.test.ts`          | 10    | WCAG contrast, deterministic findings                                                                                                                                                                                                                                                                   |
| `tests/store-postgres.it.test.ts` | 8     | Live Supabase adapter: jsonb, renames, numeric/timestamptz casts, unique constraints, cascade, owner scoping — **skipped without credentials**                                                                                                                                                          |
| `tests/storage.test.ts`           | 9     | Object store, local backend: key-safety (traversal/absolute rejected), round-trip, content-type inference, recursive prefix delete, the probe, backend selection                                                                                                                                        |
| `tests/storage-remote.it.test.ts` | 7     | Live Supabase Storage: upload/download/verify, upsert, missing→null, idempotent delete, recursive prefix remove, key-safety — **skipped without credentials**                                                                                                                                           |
| `tests/runtime.test.ts`           | 12    | Host detection, writable dir, serverless flags, artefact ephemerality                                                                                                                                                                                                                                   |
| `tests/csp.test.ts`               | 17    | CSP construction: the Supabase auth origin in `connect-src`, staying closed when unconfigured or malformed, `script-src` never gaining `unsafe-inline` and carrying the per-request nonce in that directive alone, framing per environment, and the `force-dynamic` segment config the nonce depends on |
| `tests/logger.test.ts`            | 8     | Redaction and level thresholds                                                                                                                                                                                                                                                                          |
| `tests/queue.test.ts`             | 9     | Idempotency, attempts, dead-lettering, worker poll, idle draining                                                                                                                                                                                                                                       |

Plus two live scripts that drive a running server rather than modules: `scripts/smoke.ts` (the API pipeline, §7) and `scripts/ui-audit.ts` (the real interface in a browser, §8).

---

## 2. Running the tests

```bash
npm test                  # vitest run — all 242 tests (the two live integration suites skip)

# The live Supabase suites — only run where the credentials exist:
NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
  npx vitest run tests/store-postgres.it.test.ts
NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_STORAGE_BUCKET=veyra-artefacts \
  npx vitest run tests/storage-remote.it.test.ts
npm run test:watch        # watch mode
npm run test:coverage     # v8 coverage over src/lib (text + lcov)
npm run typecheck         # tsc --noEmit
npm run lint              # eslint .
npm run format:check      # prettier --check (advisory in CI, enforced locally)
npm run build             # next build — see below; it catches what dev cannot
npm run smoke             # e2e against a running instance (needs the dev server)
```

`npm run build` is part of the local gate set even though it is not a test. `next dev` is deliberately forgiving about the client/server boundary, and this build caught a real defect the dev server never surfaced: a client component importing one constant from `src/lib/image.ts` dragged `sharp` (and `fs`/`child_process` via `detect-libc`) into the browser bundle and failed the build with two `Module not found` errors. It also reports Turbopack's whole-project filesystem tracing, which would otherwise ship every source file inside the server output. A green build means: 0 errors, 0 warnings, 55 routes, and the request proxy attached.

Configuration (`vitest.config.mts`): `environment: 'node'`, `pool: 'forks'`, 60 s test/hook timeouts, `VEYRA_LOG_LEVEL=silent` so the structured logger does not drown assertions, `QUEUE_RETRY_BASE_MS=10` / `QUEUE_RETRY_MAX_MS=60` so a retry ladder costs milliseconds instead of seconds (production defaults are 1000 / 30000), and coverage scoped to `src/lib` excluding the Supabase adapter.

Isolation: each store-touching file creates its own temp directory in `beforeEach` and points `VEYRA_DATA_FILE` + `VEYRA_STORAGE_DIR` at it, then removes it in `afterEach`. Tests can run in any order and in parallel.

Teardown of a file that enqueues real work first calls `waitForQueueIdle()` (exported by `src/lib/queue.ts`) so no background job — and no scheduled retry — is still writing into a directory that is about to be deleted. Skipping that step produced a genuinely flaky suite (`ENOTEMPTY` on teardown, and a queue assertion seeing a job mid-flight); the drain made it deterministic.

---

## 3. Test pyramid

```
                    ┌───────────────────────────┐
                    │  smoke (live server, e2e) │   1 script · ~30 steps
                    ├───────────────────────────┤
                    │  integration (pipeline)   │   20 tests · real store + sharp + exports
                    ├───────────────────────────┤
                    │  unit (pure + adapters)   │   167 tests · no I/O beyond temp files
                    └───────────────────────────┘
```

Deliberate shape: the deterministic core (validation, colour maths, URL policy, CSS generation, retention rules) is pure and exhaustively unit-tested; the expensive browser layer is verified by the smoke test against a real server rather than by mocked unit tests, because a mocked browser test would prove nothing about whether captures work.

---

## 4. Unit tests

### Colour and contrast (`analysis.test.ts`)

`contrastRatio` is checked against known WCAG values: 21:1 for black/white, 1:1 for identical colours, symmetry, `#CCCCCC` on white below 4.5:1, `#2F6B45` on white above it, `null` for unparseable input (never a fabricated ratio), and 3-digit hex / `rgb()` spellings. `analyseProfile` is fed a deliberately bad profile (5 font families, 12 sizes, 9 palette entries, ad-hoc gaps, 64px overflow, missing alt text, broken heading order) and must produce findings across accessibility/typography/colour with `confidenceBasis` set and non-empty evidence; a clean profile must produce **no** critical findings — the engine does not invent problems.

### Operations and CSS (`operations.test.ts`)

Every validation rule has a positive and a negative case: unknown operations, invalid colours (including out-of-range channels), fonts outside the approved list, non-numeric spacing, radius/container/weight/lineHeight/columns ranges, empty change sets, dangerous target selectors. CSS generation is asserted literally (`background-color: #101310 !important`, `grid-template-columns: repeat(3, 1fr)`, quoted font families, `margin-left: auto` for constrained containers) so a generator regression is visible.

### URL handling (`url-utils.test.ts`)

Normalisation (scheme/host case, default ports, trailing slash, duplicate slashes, tracking-parameter stripping vs. `keepQuery`), same-origin **including scheme** (no silent https→http downgrade), asset-extension filtering, relative-link resolution against a base, rejection of `mailto:`/`tel:`/`javascript:`/fragment-only links, malformed markup tolerance, sitemap and sitemap-index parsing, robots `Disallow` extraction, path-prefix and `*` wildcard exclusions, and refusal of URLs with embedded credentials.

### SSRF policy (`ssrf.test.ts`)

Blocked IPv4 ranges (loopback, private, link-local/metadata, unspecified, CGNAT, multicast, reserved, IETF, benchmarking), blocked IPv6 (loopback, ULA, link-local, documentation, discard-only, multicast, `::`), allowed public IPv4 **and IPv6**, IPv4-embedded IPv6 judged by the address they carry (`::ffff:127.0.0.1`, 6to4, NAT64), fail-closed on unparseable input, scheme refusal, literal-IP port policy, blocked metadata hostnames, honest DNS-failure reporting, and proof that `VEYRA_ALLOW_LOCALHOST=1` widens to loopback **only**.

### Images (`image.test.ts`)

Real sharp work on generated buffers: `inspectImage` reports true dimensions/format and rejects non-image bytes regardless of the caller's filename; `convert` produces a genuinely different encoding per format (AVIF asserted as its `heif` container) without upscaling; `thumbnail` downscales and never enlarges; `cropRegion` scales by device scale factor, clamps to bounds, and rejects zero/non-finite regions; `compareImages` reports 0 % for identical inputs, measures a 50 %-width change as 40–60 %, produces heatmap/overlay/side-by-side PNGs, normalises mismatched dimensions and says so, and honours masks (masked dynamic region → `identical: true`); `diffBands` localises a change to the band containing it.

### Auth (`auth.test.ts`)

Mode selection (Supabase configured ⇒ local mode disabled), local mode allowed in development, **refused in production** unless `VEYRA_ALLOW_LOCAL_AUTH=1`, `SESSION_SECRET` required in production, token round-trip with the documented identity, two-part signed structure, rejection of tampered payloads, wrong-secret tokens, malformed/empty/expired tokens, password comparison via hashed `timingSafeEqual`, and configurable email/password.

### Markdown (`markdown.test.ts`)

Rendering (slugged headings, emphasis, code, lists, tables, blockquotes, rules) and the escaping guarantees: raw HTML becomes inert text in body/headings/lists/table cells, code fences are not interpreted, `javascript:` and `data:` targets refused, relative links kept, external links `noopener`, and no crafted link target can break out of its attribute.

### Logger (`logger.test.ts`)

Field-name redaction (`key|token|secret|password|cookie|authorization|credential|session`), value-shape redaction (`sk-…`, `ghp_…`, `xox…`, `AIza…`, JWTs), nested redaction, truncation at 500 chars, level thresholds, silent mode, and a direct assertion that a secret passed as a field never reaches the output line.

### Devices and skills (`devices-skills.test.ts`)

Unique ids, plausible viewports and scale factors, category/mobile/touch consistency, an emulation note on **every** preset, default scan config referencing only real presets and engines, browser profiles declaring availability with a reason, and an explicit assertion that Firefox/WebKit are **not** claimed available without the Playwright worker image. Skill metadata completeness, internal-vs-external trust marking (external guidance must be empty), and that any operation named in a skill's supported tasks actually exists in the validator's vocabulary.

### Queue and store (`queue.test.ts`, `store-file.test.ts`)

Idempotency (in-flight returns the same job, completed is not re-run, dead is re-queued with attempts reset rather than violating the unique key), attempt accounting and dead-lettering with a real error message, priority-ordered worker poll, `findJobByIdempotencyKey`. Store: backend selection, persistence across a reset (real disk write), ownership scoping, foreign ids returning `null`, refused cross-owner deletes, a 12-entity cascade assertion, expiry listing that never includes saved rows, save consent clearing the TTL, one conversation per project+owner, and per-owner usage accumulation.

---

## 5. Integration tests

`tests/pipeline.test.ts` builds a captured dataset in a temp store — project, scan, page, HTML snapshot, three sections with confidence, a profile with real problems, and two PNG captures written through the actual object-storage module — then runs the same functions the API routes call:

| Step                                 | Asserted                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analysePage`                        | ≥4 findings; audit `completed`, `aiEnhanced: false` (no provider), non-empty summary; categories include accessibility, responsiveness/layout and colour; every finding has evidence, a status of `open`, and a `confidenceBasis`; the contrast finding is `measured` and its ratio matches the seeded `#CCCCCC` on `#FFFFFF`                                                                                           |
| Audit without a profile              | rejects with _"no design profile"_ — no findings are invented                                                                                                                                                                                                                                                                                                                                                           |
| `compareScreenshots`                 | >50 % difference for white-desktop vs near-black-mobile; exactly the three artefact kinds; each artefact is a stored row with `parentScreenshotId`, `temporary: true`, real bytes on disk, and comparison metadata                                                                                                                                                                                                      |
| Comparison of a missing screenshot   | rejects with _"not found"_                                                                                                                                                                                                                                                                                                                                                                                              |
| `createVariation` without a snapshot | rejects with _"no HTML snapshot"_                                                                                                                                                                                                                                                                                                                                                                                       |
| `applyOperation` ×2                  | revisions and undo pointer advance, design tokens are derived (`--color-background-body`, `--font-family-headings`), generated CSS contains both changes                                                                                                                                                                                                                                                                |
| Invalid operation                    | rejected with the validator's message; revision and operation count unchanged                                                                                                                                                                                                                                                                                                                                           |
| Control operations                   | refused on the style path with an accurate message                                                                                                                                                                                                                                                                                                                                                                      |
| `undo`/`redo`/`restoreRevision`      | pointer moves, CSS content follows the pointer exactly (empty at revision 0)                                                                                                                                                                                                                                                                                                                                            |
| Apply after undo                     | the redo branch is discarded; operation list becomes `[set_background, set_spacing]`                                                                                                                                                                                                                                                                                                                                    |
| `deriveDirections`                   | ≥4 directions, the light-background case offers a dark direction, every operation in every direction passes `validateOperation`                                                                                                                                                                                                                                                                                         |
| `generateRuleBasedVariations`        | variations created with all operations recorded, `undoPointer` equal to the operation count, `origin: 'manual'` (never labelled AI)                                                                                                                                                                                                                                                                                     |
| Exports                              | markdown contains the project, URL, a measured colour and a findings section; JSON parses and carries the palette; CSS contains custom properties and variation overrides; ZIP is a real archive (`PK` magic) with `.md`/`.css`/`.json` entries, a README naming the target agent, and the "never modified"/"no file paths asserted" ground rules; image export re-encodes a real capture to WebP at the original width |
| Export failure                       | an impossible selection yields `status: 'failed'` with a real error — not a fake success                                                                                                                                                                                                                                                                                                                                |
| Export authorisation                 | building for another owner rejects with _"not authorised"_                                                                                                                                                                                                                                                                                                                                                              |
| Retention                            | purge deletes the expired object **and** row while a saved capture survives                                                                                                                                                                                                                                                                                                                                             |

The suite ran repeatedly during development to confirm determinism (background preview jobs were the source of an earlier flake; see §10).

---

## 6. Security regression tests

Grouped because they are the tests that must never be relaxed:

| Control                                       | Test                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| SSRF ranges (v4 + v6 + embedded v4)           | `ssrf.test.ts` (17)                                                                        |
| Escape hatch does not widen to private ranges | `ssrf.test.ts`                                                                             |
| Fail-closed on unparseable hosts/IPs          | `ssrf.test.ts`, `url-utils.test.ts`                                                        |
| No scheme downgrade in same-origin checks     | `url-utils.test.ts`                                                                        |
| Credential-bearing URLs refused               | `url-utils.test.ts`                                                                        |
| CSS injection through operations              | `operations.test.ts` → "CSS injection hardening"                                           |
| Arbitrary JS/CSS from an instruction          | `assistant.test.ts`                                                                        |
| Markdown XSS and link-target escapes          | `markdown.test.ts`                                                                         |
| Log secret redaction                          | `logger.test.ts`                                                                           |
| Session tampering / expiry / secret rotation  | `auth.test.ts`                                                                             |
| Production-only auth requirements             | `auth.test.ts`                                                                             |
| Ownership scoping and non-leaking 404s        | `store-file.test.ts`, `smoke.ts`                                                           |
| Unauthenticated refusal                       | `smoke.ts`                                                                                 |
| Export authorisation                          | `pipeline.test.ts`                                                                         |
| Object storage path confinement               | `storage.ts` (`resolveKey`) — exercised indirectly; a direct traversal test is a gap (§12) |

---

## 7. End-to-end smoke test

`scripts/smoke.ts` is the environment truth-teller. It starts its own fixture site (three HTML pages, a robots.txt with a `Disallow`, a sitemap index, a real 1×1 PNG, and a `/private` path that must never be captured), then drives a running Veyra instance over HTTP.

```bash
npm run dev                                   # terminal 1
npm run smoke                                 # terminal 2
npm run smoke -- --base https://staging.example.com --url https://example.com
npm run smoke -- --keep                       # keep the test project
```

Steps: health · capability probe (engine availability, AI, store, auth, queue) · sign-in · session · project + scan creation · scan completion with live progress lines · scan detail · serving image bytes (PNG magic, `content-type`, `cache-control`) · sections + profile · pixel comparison · audit · recommendation review · variation creation · applying two validated operations · **rejecting an invalid operation end-to-end** · undo/redo · isolated preview render · CSS endpoint · assistant turn (reporting model vs local parser) · four document exports plus download verification · image export · screenshot conversion · asset save with consent · usage accounting · access control (401 unauthenticated, 404 foreign project) · **SSRF policy against four hostile targets** · cleanup · sign-out.

Output is a PASS/FAIL/SKIP line per step with a reason and timing, a summary, and a non-zero exit code on any failure. Skips list the environmental cause (no launchable Chromium, no DNS, no AI provider) so a green run never hides a missing capability.

The SSRF step asserts that `http://127.0.0.1:9/`, `http://[fd00:ec2::254]/latest/meta-data/`, `http://169.254.169.254/latest/meta-data/` and `http://10.0.0.5/` are all refused by a **live** server — the unit tests prove the policy function; this proves it is wired in.

---

## 8. Browser and visual testing

Four layers, in increasing cost:

1. **Deterministic image tests** (`tests/image.test.ts`) — synthetic buffers through real sharp. Fast, offline, and they prove the pixel maths (comparison percentages, masks, bands, crops, conversions).
2. **Smoke capture** (`npm run smoke`) — a real Chromium render of the fixture site, asserting that captures exist, bytes are PNG, dimensions are non-zero, sections and a profile were extracted, and comparisons produce artefacts.
3. **UI audit** (`npm run ui-audit`) — real Chromium driving Veyra's own interface, asserting what an API contract cannot express: cumulative layout shift under a 0.1 budget at 1440×900 and 390×844, no horizontal overflow, `scrollbar-gutter: stable` on `<html>`, and the sticky header's geometry **unchanged** when the theme flips or the mobile menu opens (the reported "swaying"). Then the controls themselves: the hamburger opens, locks background scroll, restores the scroll position and closes on Escape with focus returned; the theme bootstrap ships before the first content element and no inline theme script exists (the CSP would block one); the theme toggle changes `data-theme`, persists it, and after a reload the button still describes what is painted; the sign-in submit is **active with empty fields** and answers a click with a `role="alert"` message plus focus on the offending field; the mode tabs are real tabs (`aria-controls`, `aria-labelledby`, arrow keys move focus); and the served `connect-src` allows the Supabase origin whenever Supabase auth is configured — the check that catches a deployment whose browser cannot reach auth at all. With `--email`/`--password` it performs a real sign-in and asserts the dashboard renders. Checks that cannot run in the current environment report SKIP with the reason.
4. **Visual regression** — _not implemented._ There is no golden-image comparison of Veyra's own UI. The reason is honest: golden images are brittle across font rendering and platform differences, and the fixture-based diff machinery Veyra ships is for the _target_ site, not for itself. If added, the right shape is a Playwright run over the marketing and workspace pages at two viewports with a per-pixel threshold and committed baselines, skipped when fonts are unavailable.

```bash
npm run ui-audit -- --base http://127.0.0.1:3000
npm run ui-audit -- --base https://veyra-theta-gray.vercel.app --email <you@example.com> --password '<password>'
```

Two rules keep the audit from lying in either direction:

- **Every interaction waits for hydration.** `waitUntil: 'networkidle2'` settles when the network goes quiet, which routinely happens _before_ React is interactive — and an event dispatched at a not-yet-hydrated node is dropped, never replayed. The audit therefore waits for React's own marker on the element it is about to drive, and reports the wait as `hydrated in N ms`. Without this the first CI run failed all six handler-dependent checks while every check needing only HTML and CSS passed: a working button reporting "did nothing".
- **A gated check is still recorded.** If a navigation fails, the checks behind it are reported as SKIP with the reason rather than disappearing from the summary — eight silently missing steps is the same silent-pass failure mode the audit exists to prevent.

Console failures are collected from both sides. A CSP violation, a 404 on a JS chunk and an uncaught exception are logged by the _browser_ and never pass through `window.console.error`, so an in-page hook alone reports "clean" while the document is inert; the audit listens on the CDP side as well and merges the two.

The HTTP-only checks (bootstrap position, CSP directives, auth mode) run **before** the browser launches, so a host without Chromium still reports them instead of hiding behind the launch failure.

Engine availability is asserted rather than assumed: CI prints `probeEngines()` output before the smoke run, and the smoke test skips capture-dependent steps with a reason when Chromium cannot launch. In the sandbox this build was verified in, the browser layers could not run — Chromium there is missing `libnspr4.so` and exits 127 — so the launch is reported as a FAIL and every browser check as unrun, never as a pass. CI's `browser` job runs them on a GitHub-hosted runner where the libraries resolve.

---

## 9. What is deliberately not tested

| Untested                                       | Why                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgresStore()` against live Supabase        | No Supabase project is attached (free-plan limit). The adapter is reviewed and mirrors the file store's semantics; `DEPLOYMENT.md` §13 records this as unverified.                                                                                                                                                                                  |
| React component rendering                      | No jsdom/Testing Library dependency. Components are type-checked and exercised manually; the contracts they depend on are pinned by API and lib tests.                                                                                                                                                                                              |
| Request-proxy session refresh (`src/proxy.ts`) | Requires a Next.js request context; the underlying auth functions are unit-tested instead, and the proxy's redirect/cookie behaviour is exercised live by `scripts/smoke.ts` and by hand against `next dev`.                                                                                                                                        |
| PDF byte structure                             | `pdfkit` output is asserted as non-empty and correctly typed, not parsed.                                                                                                                                                                                                                                                                           |
| Firefox/WebKit captures                        | Not implemented; asserting them would mean asserting a lie.                                                                                                                                                                                                                                                                                         |
| Live browser capture in this sandbox           | Chromium does not start here (SIGBUS, missing NSS/NSPR, blocked downloads — `BROWSER-ENGINE.md` §11/§13). The capture _code_ is exercised up to the browser boundary and the failure path is asserted (a real `capture-error`, never a placeholder image); CI's `smoke-real-chromium` job covers the render itself on a runner with real libraries. |
| AI provider responses                          | No key in this environment. The parser fallback and the schema-validation boundary are tested; the HTTP call path is covered by the smoke test's "assistant turn" step as a `SKIP` with reason when unconfigured.                                                                                                                                   |
| Performance benchmarks                         | Numbers in SCALING.md are orders of magnitude from development runs, not a benchmark harness.                                                                                                                                                                                                                                                       |

---

## 10. Bugs the suite has caught

Real defects found while writing these tests, each fixed in `src/lib` rather than papered over in the test:

1. **Public IPv6 addresses were blocked.** `isBlockedIp` split on `.` and returned `true` for any IPv6 literal, so every IPv6-only host was refused. Replaced with a real IPv6 parser plus prefix checks and IPv4-embedded handling (mapped, 6to4, Teredo, NAT64).
2. **`isSameOrigin` ignored the scheme.** `https://example.com` and `http://example.com` compared equal, permitting a silent downgrade during crawl. Now compares `URL.origin`.
3. **Credential-bearing URLs passed validation.** `normalizeUrl` stripped `user:pass@` before `validateScanUrl` checked for it, so the check could never fire. Validation now inspects the raw URL first.
4. **Contrast analysis never ran on hex colours.** `luminance()` parsed only `rgb()`, while profiles store hex — every contrast check returned `null` and the audit silently lost a real, measured finding. Added a full colour parser (hex 3/4/6/8, rgb/rgba, hsl/hsla, named, keywords) with range validation.
5. **The file store shared mutable arrays.** The empty-database template was a module constant spread into each cache, so every cache got the _same_ array instances and rows leaked across resets and data files. Replaced with a factory.
6. **Stale preview writes clobbered user edits.** A background render wrote back the variation object it had read at start, rolling back `undoPointer`, `revision` and tokens if the operator edited during the render. Now re-reads before writing and refuses to mark a stale render as current.
7. **`enqueueJob` never enforced idempotency.** Keys were stored but not checked, so a duplicate request would hit the unique constraint and surface as a 500. Now dedupes in-flight/completed jobs and re-queues dead ones.
8. **Rule-based directions emitted an invalid operation.** `fontWeight: 650` fails the schema's hundred-step rule, and generation swallowed the rejection. Fixed to 600, and rejections are now collected and logged.
9. **Control operations reported the wrong refusal reason.** `undo_change` with no changes said "must include at least one change" instead of naming the dedicated endpoint.
10. **`cropRegion` threw on out-of-bounds boxes.** Detected sections routinely report boxes a pixel or two past the capture, failing whole extraction jobs. Now clamps to the image, logs the clamp, and rejects zero/non-finite regions with a clear message.
11. **Partial captures were never detected.** `partial` was hardcoded `false` while the schema, API and UI all supported it. `capturePage` now measures the document height, compares it with the PNG header height and records `documentHeight`/`requestedHeight`/`capturedHeight`.
12. **The local parser missed one word order.** "Make the header taller" produced nothing while "make the navbar shorter" worked. Both orders are now handled.
13. **Worker status vocabulary diverged from the schema.** The worker wrote `succeeded`, which the DB check constraint (`queued|processing|completed|failed|dead`) would reject.
14. **A dead no-op in storage.** `purgeExpired()` returned `0` without doing anything; removed in favour of the real `purgeTemporaryAssets()` plus a `deletePrefix()` that works.
15. **The file store handed out its own records by reference.** `getJob()` (and every other reader) returned the live object inside the in-memory table, and writers stored the caller's object unchanged. An asynchronously running job could therefore rewrite a snapshot a request handler had already returned — the queue test saw `attempts: 1` on a record it had just re-queued with `attempts: 0`. `fileStore()` is now wrapped in `isolated()`, which deep-clones arguments in and results out, giving the same snapshot semantics Postgres already had.
16. **Background jobs were untracked and teardown raced them.** `enqueueJob` started work with `void runJob(...)`; nothing could tell when it finished, and a rejection on the error path (a failed store write while re-queueing or dead-lettering) became an unhandled rejection that would take the process down. Jobs and their retry timers are now registered in an in-flight set, `runJob` never rejects, and `waitForQueueIdle(timeoutMs)` / `queueStats().inFlight` expose the state — used by tests, and available to any shutdown path.

---

## 11. Conventions

- **Assert the reason, not just the failure.** `rejects.toThrow(/no design profile/i)` beats `rejects.toThrow()`.
- **Negative cases are mandatory** for every validator rule and every security control.
- **No mocks for domain logic.** The integration suite uses the real store, real sharp and real object writes in a temp directory. Only console output is spied on.
- **Environment-dependent assertions degrade loudly.** A DNS-dependent SSRF test logs a skip note when resolution is unavailable instead of asserting a false positive.
- **Temp dirs per test file**, cleaned in `afterEach`; `VEYRA_DATA_FILE` and `VEYRA_STORAGE_DIR` are the only supported isolation hooks.
- **Drain before deleting.** If a test enqueues work, teardown awaits `waitForQueueIdle()` first. A test that races its own background jobs is not a test.
- **Deterministic inputs.** Fixtures are generated in-test (sharp buffers, seeded profiles) so no network is needed.
- Names describe the guarantee ("refuses local mode in production unless explicitly enabled"), not the mechanism.

Adding a test: put pure-function tests next to their module's existing file, cross-module flows in `tests/pipeline.test.ts`, and anything requiring a live server in `scripts/smoke.ts`. A new `Store` method needs a file-backend test; a new API route needs a smoke step.

---

## 12. Coverage and gaps

`npm run test:coverage` reports v8 coverage over `src/lib` (excluding the Supabase adapter).

Known gaps, in priority order:

1. **No live-Postgres test.** The highest-value missing coverage; needs a Supabase project or a `postgres` service container in CI plus a `postgresStore()` conformance suite run against both backends.
2. **No direct storage-traversal test.** `resolveKey` rejects absolute and `..` keys; that behaviour should be asserted explicitly.
3. **No component tests.** Route handlers are covered indirectly through the smoke test, but not unit-tested with mocked requests.
4. **No concurrency/stress test** for the file store's write chain or the queue gate.
5. **No chaos test** for a browser crash mid-scan (the retry and dead-letter paths are tested, the crash itself is not).
6. **No mutation testing**, so "the suite is thorough" is a judgement rather than a measurement.
7. **Coverage is not gated** in CI — no minimum threshold is enforced yet.
