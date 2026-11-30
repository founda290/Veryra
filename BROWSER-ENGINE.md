# Browser engine

Everything visual in Veyra comes from a real browser render. This document describes the capture pipeline, the readiness strategies, how engine availability is probed rather than assumed, what happens when a render stops short, and how the browser is isolated from the application.

- [1. Engine inventory](#1-engine-inventory)
- [2. Device presets](#2-device-presets)
- [3. Capture pipeline](#3-capture-pipeline)
- [4. Readiness strategies](#4-readiness-strategies)
- [5. Section detection and the design profile](#5-section-detection-and-the-design-profile)
- [6. Isolated redesign previews](#6-isolated-redesign-previews)
- [7. Partial captures and honest degradation](#7-partial-captures-and-honest-degradation)
- [8. Failure taxonomy](#8-failure-taxonomy)
- [9. Runtime requirements](#9-runtime-requirements)
- [10. Performance characteristics](#10-performance-characteristics)
- [11. Security posture](#11-security-posture)
- [12. Adding Firefox and WebKit](#12-adding-firefox-and-webkit)
- [13. Known limitations](#13-known-limitations)

---

## 1. Engine inventory

| Engine       | Driver                                   | Status in this build                         | Reason                                                                                                   |
| ------------ | ---------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Chromium** | `puppeteer-core` + `@sparticuz/chromium` | **Available** — proven to launch and capture | Bundled binary, no browser download step                                                                 |
| **Firefox**  | Playwright (worker image)                | **Unavailable**                              | Requires the Playwright Firefox build; browser downloads fail in the current sandbox (restricted egress) |
| **WebKit**   | Playwright (worker image)                | **Unavailable**                              | Requires the Playwright WebKit build; same constraint                                                    |

`probeEngines()` launches Chromium and reports its real version string; for Firefox and WebKit it returns `available: false` with the reason. The probe is exposed at `GET /api/meta?engines=1` and `GET /api/health?engines=1` (browser probing is opt-in on the health route because launching Chromium is expensive — it should not happen on every orchestrator ping).

**No silent substitution.** A capture task on an unavailable engine fails with a recorded error:

```
Engine "firefox" is not available in this worker. Chromium is available;
Firefox/WebKit require the Playwright Docker worker (see BROWSER-ENGINE.md).
```

The task row keeps that message, the scan counts it as `failed`, and the UI shows the engine list with availability. Veyra never renders Firefox work in Chromium and reports it as Firefox.

---

## 2. Device presets

13 presets in `src/lib/devices.ts`, each with a real viewport, scale factor, mobile/touch flags and an emulation note:

| Category | Presets                                                        |
| -------- | -------------------------------------------------------------- |
| Desktop  | 1920×1080, 1600×900, 1440×900, 1366×768, 1280×800 (scale 1)    |
| Tablet   | 1024×1366, 834×1194, 768×1024 (scale 2, touch)                 |
| Mobile   | 430×932, 412×915, 390×844, 375×812, 360×800 (scale 2–3, touch) |

Every preset carries `emulationNote`, which the UI renders next to the capture. The product claim is "captures across device presets", not "tested on physical devices" — the note exists so nobody has to guess.

`mergeConfig()` drops unknown preset ids, caps the selection at 8 presets, 3 engines and 2 capture types per scan, and clamps `delayMs` to 0–20000. A request for 40 presets cannot produce a 40× capture fan-out.

---

## 3. Capture pipeline

```
capture task (page × device × engine × capture type)
  │
  ├─ 1. SSRF re-check of the URL immediately before navigation
  │      (defeats DNS rebinding between discovery and render)
  ├─ 2. robots.txt status check — a blocked page fails the task with a reason
  ├─ 3. getBrowser(): one Chromium instance per process, reused
  ├─ 4. newPage() — a fresh page per capture (no shared cookies/storage)
  ├─ 5. setViewport({width, height, deviceScaleFactor, isMobile, hasTouch})
  │      setUserAgent() where the preset defines one
  ├─ 6. goto(url, {waitUntil, timeout})   → httpStatus, finalUrl
  ├─ 7. settle delay (config.delayMs)
  ├─ 8. scroll pass to trigger lazy-loaded media, then back to top
  ├─ 9. evaluate(SECTION_SCRIPT)  → sections + confidence     (first capture of a page)
  ├─10. evaluate(PROFILE_SCRIPT)  → measured design profile
  ├─11. content()                 → HTML snapshot for previews
  ├─12. measure document scrollHeight
  ├─13. screenshot({fullPage})    → PNG bytes
  ├─14. read width/height from the PNG header (never trusted from the request)
  ├─15. partial = fullPage && height < requestedHeight × 0.99
  └─16. page.close() in a finally block
```

Then, outside the browser:

```
putObject(screenshots/{scanId}/{taskId}.png)      full capture
putObject(…thumb.webp)                            sharp thumbnail (480px, webp q78)
screenshot row (temporary, expiresAt = now + TTL)
per detected section → cropRegion(png, boundingBox, deviceScaleFactor) → section row
profile row, html_snapshot row, page title/status/finalUrl update
```

Two details that matter for correctness:

- **Dimensions come from the PNG header** (`readUInt32BE(16)` / `(20)`), so the stored width/height describe the bytes actually written, not what was asked for.
- **Section extraction runs once per page** (on the first capture), not per device. The bounding boxes are in CSS pixels; the viewer multiplies by the capture's device scale factor when drawing overlays, and `cropRegion` does the same when cutting section images.

---

## 4. Readiness strategies

| `readiness`        | Maps to                         | Use when                                  | Caveat                                       |
| ------------------ | ------------------------------- | ----------------------------------------- | -------------------------------------------- |
| `domcontentloaded` | `waitUntil: 'domcontentloaded'` | Speed matters, content is server-rendered | Images/fonts may be missing                  |
| `load`             | `waitUntil: 'load'`             | Default; most marketing sites             | Does not wait for XHR-driven content         |
| `networkidle`      | `waitUntil: 'networkidle2'`     | Client-rendered SPAs                      | Can time out on pages with polling/analytics |

All three are followed by:

1. a configurable settle delay (`delayMs`, default 600ms),
2. a **scroll pass** stepping by `max(300px, viewport/2)` with 60ms between steps to trigger `IntersectionObserver`-based lazy loading, then a return to the top.

Navigation timeout is `BROWSER_TIMEOUT_MS` (default 45s, applied as 30s in the goto call and as a whole-job bound). A timeout produces a failed task with the timeout recorded, not a blank capture presented as success.

---

## 5. Section detection and the design profile

Both are produced by evaluating scripts inside the rendered page, so they read **computed** values rather than parsing markup.

**Sections** — semantic landmarks (`header`, `nav`, `main`, `section`, `footer`), heading-led blocks and repeated component groups, each with:

```json
{
  "sectionType": "hero",
  "selectorReference": "header.hero > div.container",
  "boundingBox": { "x": 0, "y": 96, "width": 1440, "height": 520 },
  "confidence": 0.88,
  "metadata": { … }
}
```

Detection is heuristic. `confidence` is mandatory, persisted, and rendered next to every overlay and in the sections panel — the UI never presents a heuristic box as ground truth.

**Design profile** — the audit's only input:

| Group           | Fields                                                                            |
| --------------- | --------------------------------------------------------------------------------- |
| `typography`    | families, sizes (px), weights, lineHeights                                        |
| `colors`        | primary, background, text, accent, palette (distinct computed colours)            |
| `spacing`       | commonGaps, sectionPadding                                                        |
| `layout`        | maxContainerWidth, hasHorizontalOverflow, overflowPx                              |
| `accessibility` | imagesMissingAlt/Total, headingOrder, inputsMissingLabel/Total, smallTouchTargets |
| `designTokens`  | extracted CSS custom properties                                                   |

If a page has no profile, `analysePage` refuses with _"No design profile for this page — capture it first"_. There is no fallback that invents findings.

---

## 6. Isolated redesign previews

```
html_snapshots.html  +  operationsToCss(applied operations)
        │
        ▼
<html>…<style data-veyra-override>…</style></head>   ← injected before </head>
        │
        ▼  page.setContent(html, {waitUntil:'load'})  at the chosen device preset
        ▼  300ms settle → full-page PNG
        │
screenshots row (kind: 'preview', temporary: false, saved: true,
                 metadata: {variationId, revision, operations, cssBytes,
                            isolatedPreview: true, originalSiteUntouched: true})
```

Properties this gives Veyra:

- **The live site is never contacted.** No requests, no side effects, no possibility of modifying a third party's website.
- **No credentials are needed**, so there is nothing to leak.
- **Deterministic re-render.** The same snapshot + the same operation list = the same preview, so undo/redo and exports are reproducible.

Fidelity, stated in the UI and in exports:

- Faithful: colours, typography, spacing, radii, shadows, layout, alignment, container width — the style-level operations Veyra validates.
- **Not** reproduced: scripts and their effects, XHR/live data, auth-gated content, third-party embeds, service workers, animations that depend on runtime JS.

The preview job re-reads the variation before writing back. If the operator applied or undid an operation while the render was in flight, the artefact is kept (its metadata records the revision it was rendered from) but is **not** marked as the current state — a stale render is never presented as the result of the latest edit.

---

## 7. Partial captures and honest degradation

Chromium caps the height of a single screenshot by its maximum texture size, and some pages grow while they are being measured (infinite scroll, streaming content, late layout shifts). Rather than silently returning a truncated image as "the page", `capturePage` measures the document and compares:

```ts
const requestedHeight = Math.round(documentHeight * deviceScaleFactor);
const partial = isFullPage && height < requestedHeight * 0.99; // 1% tolerance for rounding
```

When `partial` is true:

- the `screenshots.partial` column is set,
- `metadata` records `documentHeight`, `requestedHeight`, `capturedHeight`,
- a `warn` log line is written with the URL, device and both heights,
- the viewer renders a warning: _"Partial capture. The renderer stopped at {captured}px instead of the requested document height ({requested}px). The missing area was never rendered and is not shown."_

Related honesty mechanisms:

| Situation                          | What the user sees                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| Scan hit a page or capture ceiling | `limitReached = true` + a note: "this is a partial scan of the site, not a complete one"          |
| Page blocked by robots.txt         | page row `status: blocked`, `errorCode: robots-disallowed`, listed in the pages table             |
| Capture task failed                | task row with the verbatim error; counted separately from successes                               |
| Engine unavailable                 | task fails with the engine message; engine list shows availability and reason                     |
| Object expired                     | `/api/screenshots/{id}/image` returns `404` explaining the TTL; the viewer shows an expired state |
| Preview render failed              | `502` with "Preview rendering failed. No change has been visually confirmed."                     |
| Section crop out of bounds         | region clamped to the image, `warn` logged; a zero-sized region is rejected with a clear error    |

---

## 8. Failure taxonomy

Errors recorded on `capture_tasks.error` and `discovered_pages.error_code`:

| Code / message                               | Cause                                                 | Retried?                   |
| -------------------------------------------- | ----------------------------------------------------- | -------------------------- |
| `robots-disallowed`                          | robots.txt `Disallow` matched                         | No — policy, not a fault   |
| `ssrf-blocked`                               | Re-validation before navigation refused the URL       | No                         |
| `net::ERR_NAME_NOT_RESOLVED`, `ENOTFOUND`    | DNS failure                                           | Yes (up to `maxAttempts`)  |
| `Navigation timeout of Nms exceeded`         | Slow or hanging page                                  | Yes                        |
| `net::ERR_CERT_*`                            | TLS problem at the target                             | Yes (usually permanent)    |
| `Engine "x" is not available in this worker` | Firefox/WebKit requested without the Playwright image | No — will fail identically |
| `Screenshot object missing`                  | Object purged between render and read                 | No                         |
| `Unknown job type "x"`                       | Programming error                                     | No → dead-letter           |

Retries use exponential backoff `min(30s, 1s·2^attempts)` + jitter, then dead-letter at `maxAttempts` (2 for captures, 3 default). Dead jobs keep their last error for diagnosis.

---

## 9. Runtime requirements

**Chromium shared libraries.** `@sparticuz/chromium` ships a binary, but it links against system libraries. The container images install the real packages:

```
libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0
libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0
libcairo2 libasound2 libatspi2.0-0 libx11-6 libxcb1 libxext6 libxi6 libxtst6
fonts-liberation fonts-dejavu-core
```

> **Do not stub these libraries.** In an earlier restricted sandbox Chromium was made to launch by pointing `LD_LIBRARY_PATH` at placeholder objects built with `gcc -shared` (`libnss3.so`, `libnssutil3.so`, `libsmime3.so`, `libssl3.so`, `libnspr4.so`, `libplc4.so`, `libplds4.so`). That was a development expedient only: it produced a browser that started but had **no working TLS**, so every real HTTPS capture failed. A production image must install the genuine packages, as `Dockerfile` and `Dockerfile.worker` do.

> **Current sandbox: no browser at all.** As of this build the same trick no longer helps — the binary `@sparticuz/chromium` extracts (`/tmp/chromium`, 65 MB) dies immediately with `SIGBUS` and an empty stderr, with and without the stubs on `LD_LIBRARY_PATH`, and Playwright's download host is outside the egress allowlist. Capture therefore fails loudly: a live scan of `https://example.com/` completed discovery, queued 4 tasks and finished `failed` with `errorSummary: "1 of 1 page(s) failed: https://example.com/ (capture-error)"`. Nothing is simulated in its place. `npm run smoke` reports those steps as FAIL/SKIP with the real reason; CI's `browser` job (`Capture pipeline (real Chromium)`) runs on a GitHub-hosted runner where the libraries resolve normally, and drives the full capture chain green — the same free runner that `.github/workflows/worker.yml` uses to drain the production queue without Docker (see `WORKER.md`).

**Fonts.** Without `fonts-liberation`/`dejavu`, captures render with fallback metrics and text measurement drifts. The images install them; a bare Node image will not.

**Memory.** Budget ~350–800 MB per concurrent render. `WORKER_CONCURRENCY` (default 2) bounds simultaneous renders per process; `docker-compose.yml` caps the worker at 2 GB.

**Non-root.** Both images run as uid 1001 with `tini` as PID 1. Chromium is launched with `--no-sandbox --disable-setuid-sandbox`, which is the standard container configuration; running as an unprivileged user is the compensating control, and `/dev/shm` should be sized adequately (or `--disable-dev-shm-usage` added) on hosts with a small default.

---

## 10. Performance characteristics

Measured behaviour of the pipeline (orders of magnitude, not a benchmark claim):

| Step                                            | Typical cost                   |
| ----------------------------------------------- | ------------------------------ |
| Browser cold start (first capture in a process) | 1–3 s                          |
| Subsequent page render (`load` + 600 ms settle) | 1–4 s                          |
| `networkidle2` render on a chatty page          | up to the 30 s timeout         |
| Section + profile evaluation                    | 50–300 ms                      |
| Full-page PNG at 1440×~3000                     | 0.5–3 MB, 100–400 ms to encode |
| sharp thumbnail (480px webp)                    | 20–60 ms                       |
| Section crops (per section)                     | 10–30 ms each                  |
| Pixel comparison + 3 artefacts                  | 150–500 ms                     |
| Isolated preview render                         | 0.8–2 s                        |

The browser instance is created once per process and reused; each capture gets a fresh page. Concurrency is gated, so a 40-page × 2-device scan produces 80 queued tasks that drain at `WORKER_CONCURRENCY` rather than launching 80 renders.

---

## 11. Security posture

Full detail in [SECURITY.md](SECURITY.md) §2–3. Browser-specific points:

- The URL is **re-validated immediately before navigation**, not only at request time.
- Each capture uses a fresh page with no cookies or storage; nothing carries between targets.
- No credentials are ever injected; there is no authenticated-crawl code path.
- The preview renderer receives a stored snapshot via `setContent`, so it makes no network request to the target at all.
- Captured HTML is data. It is rendered inside Chromium, never injected into the application's own DOM, and the markdown renderer used for documents escapes by construction.
- Screenshots are served only to their owner, with `no-store` and `X-Robots-Tag: noindex`.

---

## 12. Adding Firefox and WebKit

The job contract already carries `browserEngine` per task, and the DB constrains it to `('chromium','firefox','webkit')`. To make them real:

1. In `Dockerfile.worker`, install Playwright and its browser builds:
   ```dockerfile
   RUN npm i -D playwright && npx playwright install --with-deps firefox webkit
   ```
2. Add a `playwrightCapture(opts)` path in `src/lib/browser.ts` mirroring `CaptureResult` (same fields, same partial detection, same section/profile scripts — they are plain JS and engine-agnostic).
3. Dispatch on `opts.engine` in `capturePage`; keep the current throw as the default branch so an unimplemented engine still fails loudly.
4. Update `probeEngines()` to actually launch each engine and report its version, instead of returning a static `false`.
5. Extend `scripts/smoke.ts` to scan the fixture site on all three engines and compare the captures.
6. Document cross-engine rendering differences (font metrics, scrollbar widths, form controls) as expected diff noise in comparisons.

Until steps 1–4 are done, the honest state is what ships today: Chromium is the only implemented engine and the other two report unavailable with a reason — and in the current development sandbox Chromium itself cannot start (§11), so captures fail with a recorded reason there too.

---

## 13. Known limitations

1. **Firefox and WebKit are not implemented** — see §12. Cross-engine comparison therefore compares Chromium against Chromium today.
2. **A serverless web tier has no browser at all.** `browser.ts` checks `isServerless()` before importing an engine and fails with the reason (run `workers/browser-worker.ts` elsewhere); `probeEngines()` then reports all three engines unavailable, and the Vercel build excludes the 75 MB browser package from function traces.
3. **Chromium does not start in the development sandbox** (SIGBUS on launch, no NSS/NSPR present, downloads blocked) — see §11. Every capture, preview and comparison path is implemented and unit/integration-tested up to the browser boundary, and fails with a recorded reason in this environment rather than producing a placeholder image.
4. **One browser per process.** A crashed instance is recreated on the next call, but in-flight renders in that process fail. Multi-process isolation (one browser per worker replica) is the production answer.
5. **No video or interaction recording.** Captures are still images; hover states, carousels and animations are not represented.
6. **No proxy support.** There is no egress proxy configuration, so DNS-pinning and geo-specific captures are not available.
7. **Cookie banners and consent walls are not dismissed.** What the browser sees is what is captured — including a banner covering the hero. That is the honest result, and it is visible in the capture.
8. **`networkidle2` can time out** on pages with persistent connections (analytics beacons, websockets). Use `load` + a longer settle delay for those targets.
9. **Very tall pages are truncated** (texture limits) and reported as partial; there is no stitched multi-pass capture yet. Stitching is a roadmap item.
10. **Device emulation is not device testing.** Touch behaviour, real GPU rasterisation, browser chrome height and OS-level font rendering are not reproduced.
