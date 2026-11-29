# API reference

Every route Veyra serves, its contract, and its error semantics. All routes are under `/api` except the Supabase callback.

- [1. Conventions](#1-conventions)
- [2. Route index](#2-route-index)
- [3. Authentication](#3-authentication)
- [4. Projects](#4-projects)
- [5. Scans and pages](#5-scans-and-pages)
- [6. Screenshots and comparison](#6-screenshots-and-comparison)
- [7. Audits and findings](#7-audits-and-findings)
- [8. Variations (redesign lab)](#8-variations-redesign-lab)
- [9. Assistant and AI](#9-assistant-and-ai)
- [10. Exports and assets](#10-exports-and-assets)
- [11. Operations endpoints](#11-operations-endpoints)
- [12. Error model](#12-error-model)
- [13. Rate limits](#13-rate-limits)
- [14. Client examples](#14-client-examples)

---

## 1. Conventions

|                   |                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Base URL          | Same origin as the app (no separate API host)                                                                        |
| Auth              | Session cookie — Supabase (`sb-*`) or local (`veyra_session`). Send `credentials: 'include'` from a browser.         |
| Content type      | `application/json` for requests and responses, except image/binary downloads and `text/css`                          |
| Methods           | `GET` read · `POST` create/action · `PATCH` partial update · `DELETE` remove                                         |
| Ids               | UUIDs. Ownership is resolved from the session; an `ownerId` in a body is ignored.                                    |
| Foreign resources | `404`, never `403` — existence is not leaked                                                                         |
| Request id        | `x-request-id` set by the request proxy (`src/proxy.ts`), echoed on the response _and on its redirects_              |
| Caching           | `no-store` on everything under `/api`; artefact routes add `private, no-store` and `X-Robots-Tag: noindex, nofollow` |
| Body limit        | `MAX_REQUEST_BYTES` (default 512 KB), checked before parsing                                                         |
| Runtime           | `nodejs` (sharp, pdfkit, puppeteer). Long routes set `maxDuration`.                                                  |
| Timestamps        | ISO-8601 UTC                                                                                                         |

---

## 2. Route index

| Method           | Path                                                 | Purpose                                                                             |
| ---------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| GET              | `/api/health`                                        | Liveness + dependency checks, queue and AI status                                   |
| GET              | `/api/ready`                                         | Readiness probe (storage + database)                                                |
| GET              | `/api/meta`                                          | Reference data: devices, engines, limits, operations, formats, skills, system flags |
| GET              | `/api/usage`                                         | Caller's usage, quotas and queue state                                              |
| POST             | `/api/auth/local`                                    | Local-mode sign-in (development identity)                                           |
| POST             | `/api/auth/signout`                                  | Clear the session (both modes)                                                      |
| GET              | `/api/auth/session`                                  | Current identity + system capability summary                                        |
| GET              | `/auth/callback`                                     | Supabase code exchange (HTML redirect, not JSON)                                    |
| GET/POST         | `/api/projects`                                      | List / create projects (create may queue a scan)                                    |
| GET/PATCH/DELETE | `/api/projects/{projectId}`                          | Read aggregate / rename / delete with cascade                                       |
| GET/POST         | `/api/projects/{projectId}/scans`                    | Scan history / start a scan                                                         |
| GET              | `/api/scans/{scanId}`                                | Scan status, pages, tasks, screenshots, queue stats                                 |
| GET              | `/api/pages/{pageId}`                                | Page detail, sections, profile, captures, tasks                                     |
| POST             | `/api/projects/{projectId}/pages/{pageId}/recapture` | Queue new capture tasks for one page                                                |
| GET/PATCH/DELETE | `/api/screenshots/{id}`                              | Metadata / rename + save consent / delete                                           |
| POST             | `/api/screenshots/{id}`                              | `convert` to another format, or crop a manual `region`                              |
| GET              | `/api/screenshots/{id}/image`                        | Image bytes (`?thumb=1` for the thumbnail)                                          |
| GET              | `/api/screenshots/{id}/download`                     | Attachment download (`?format=` to re-encode)                                       |
| POST             | `/api/compare`                                       | Pixel diff of two screenshots + artefacts + bands                                   |
| GET/POST         | `/api/projects/{projectId}/audits`                   | Findings & counts / run an audit                                                    |
| PATCH            | `/api/projects/{projectId}/recommendations/{recId}`  | Set review status                                                                   |
| GET/POST         | `/api/projects/{projectId}/variations`               | List / create, or generate rule-based directions                                    |
| GET/PATCH/DELETE | `/api/variations/{id}`                               | Detail+CSS / update, rename or duplicate / delete                                   |
| GET/POST         | `/api/variations/{id}/operations`                    | Operation list+CSS / apply validated operations                                     |
| POST             | `/api/variations/{id}/history`                       | `undo`, `redo` or `restore` to an order                                             |
| POST             | `/api/variations/{id}/preview`                       | Render the isolated preview on a device preset                                      |
| GET              | `/api/variations/{id}/css`                           | Generated override CSS as `text/css`                                                |
| GET/POST         | `/api/assistant`                                     | Transcript + status / one assistant turn                                            |
| GET              | `/api/ai/status`                                     | Provider, routing and disclosure state                                              |
| GET/POST         | `/api/projects/{projectId}/exports`                  | Export history / request an export                                                  |
| GET              | `/api/exports/{id}`                                  | Export status                                                                       |
| GET              | `/api/exports/{id}/download`                         | Export bytes                                                                        |
| GET/POST         | `/api/projects/{projectId}/assets`                   | Saved assets / save a capture permanently                                           |
| DELETE           | `/api/assets/{id}`                                   | Delete a saved asset and its object                                                 |
| GET              | `/api/jobs/{id}`                                     | Job status for polling                                                              |
| POST             | `/api/admin/maintenance`                             | Run the retention purge (admin only)                                                |

---

## 3. Authentication

### `POST /api/auth/local`

Local-mode sign-in. Refused with `403` when Supabase Auth is configured (there is exactly one auth path per deployment) or when local mode is disabled in production.

```json
{ "email": "dev@veyra.local", "password": "veyra-local-dev", "mode": "signin" }
```

`200` → `{ "ok": true, "mode": "local", "email": "…", "next": "/dashboard" }` + `Set-Cookie: veyra_session=…; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=604800`

Errors: `400` invalid email/missing password · `401` invalid credentials (deliberately generic) · `403` identity mismatch (local mode authenticates one documented identity) or local auth disabled · `429` more than 8 attempts/min.

### `POST /api/auth/signout`

Clears the local cookie and calls `supabase.auth.signOut()` in Supabase mode. `200` → `{ "ok": true }`.

### `GET /api/auth/session`

```json
{
  "user": { "id": "…", "email": "…", "displayName": "…", "mode": "local" },
  "auth": { "supabaseConfigured": false, "localAuthAllowed": true, "mode": "local" },
  "store": { "backend": "file" },
  "ai": { "configured": false, "providers": [], "routing": { … } },
  "host": { "platform": "node", "writableDir": "/app/.data", "ephemeralArtefacts": false, "ephemeralDatabase": false, "browserPossibleOnHost": true, "warnings": [] },
  "warnings": [],
  "queue": { "maxConcurrency": 2, "running": 0, "waiting": 0, "inFlight": 0, "redisConfigured": false, "mode": "in-process" },
  "usage": { "requests": 0, "units": 0, "estimatedCost": 0 }
}
```

`user` is `null` when unauthenticated (this route does not `401`, so the UI can render a signed-out state).

### `GET /auth/callback?code=…&next=/dashboard`

Exchanges a Supabase code for a session and redirects. A missing code, absent Supabase configuration or failed exchange redirects to `/login?error=…`. `next` must be a same-origin relative path; anything else is replaced with `/dashboard`.

---

## 4. Projects

### `GET /api/projects`

`200` → `{ "projects": [ { …Project, "stats": { "scans", "lastScanStatus", "lastScanAt", "pagesCaptured" } } ] }`, newest first.

### `POST /api/projects`

```json
{ "name": "Marketing site", "description": "…", "url": "https://example.com" }
```

`url` is optional; when present a scan is queued immediately.

`201` → `{ "project": {…}, "scan": {…} }`. If the scan was refused, `scan` is `{ "error": "…", "code": "ssrf-blocked" }` — the project still exists and the reason is reported rather than hidden.

Errors: `400` missing/oversized name · `401` · `429` >20 creations/min.

### `GET /api/projects/{projectId}`

Aggregate read used by the overview page:

```json
{
  "project": {…},
  "scans": [ … all scans … ],
  "latestScan": {…} | null,
  "pages": […], "screenshots": […captures and previews…],
  "audits": […20 most recent…],
  "recommendations": { "total": 12, "open": 5, "accepted": 4, "byPriority": { "high": 3 } },
  "variations": […], "exports": […20…], "assets": […40…]
}
```

`404` for an unknown or foreign id.

### `PATCH /api/projects/{projectId}`

`{ "name"?, "description"? }` → `200` `{ "project": {…} }`. `400` on an empty or >120-char name.

### `DELETE /api/projects/{projectId}`

Deletes stored objects first (captures, thumbnails, exports), then cascades rows. `200` → `{ "ok": true, "removedObjects": 41 }`.

---

## 5. Scans and pages

### `POST /api/projects/{projectId}/scans`

```json
{
  "url": "https://example.com",
  "config": {
    "mode": "site", // site | single | selected
    "maxPages": 10,
    "maxDepth": 2,
    "devices": ["desktop-1440", "mobile-390"],
    "engines": ["chromium"],
    "captureTypes": ["full-page", "viewport"],
    "readiness": "load", // domcontentloaded | load | networkidle
    "delayMs": 600,
    "excludePatterns": ["/admin"],
    "includeQueryParams": false,
    "extractSections": true,
    "customUrls": ["https://example.com/pricing"] // mode: selected
  }
}
```

Config is clamped server-side: pages ≤ `MAX_PAGES_PER_SCAN` (40), depth 0–6, delay 0–20000ms, ≤8 devices, ≤3 engines, ≤2 capture types, unknown presets dropped.

`201` → `{ "scan": { "id", "status": "queued", "config", "progress", … } }`

Errors: `400` missing URL, invalid URL, unsupported config · `404` unknown project · `429` with `code: "backpressure"` when the caller already has `MAX_ACTIVE_SCANS_PER_USER` (2) scans running — the response body carries the reason and `Retry-After` is set.

### `GET /api/projects/{projectId}/scans`

`200` → `{ "scans": […newest first…], "limits": { "maxPagesPerScan", "maxCapturesPerScan", "maxActiveScansPerUser" } }`

### `GET /api/scans/{scanId}?detail=0|1`

The polling endpoint. `detail=0` omits tasks, jobs and screenshots.

```json
{
  "scan": { "id", "status", "progress": { "discovered", "queued", "captured", "failed", "skipped", "blocked", "total" },
            "limitReached": false, "notes": [], "errorSummary": null, "config": {…} },
  "pages": [ { "id", "url", "status", "depth", "discoverySource", "errorCode", "httpStatus", "finalUrl", "title" } ],
  "tasks": [ { "id", "type", "status", "attempts", "maxAttempts", "error", "updatedAt" } ],
  "jobs":  [ … ],
  "screenshots": [ { "id", "pageId", "kind", "devicePreset", "browserEngine", "captureType",
                     "width", "height", "partial", "saved", "temporary", "expiresAt", "metadata" } ],
  "queue": { "maxConcurrency", "running", "waiting", "inFlight", "redisConfigured" }
}
```

Scan statuses: `queued → discovering → capturing → analysing → completed | failed | cancelled`.

### `GET /api/pages/{pageId}`

Ownership is resolved through the page's scan. `403` when the page belongs to another user's scan.
`200` → `{ "page", "scan": {id, projectId, sourceUrl, status}, "sections", "profile", "screenshots", "tasks" }`

### `POST /api/projects/{projectId}/pages/{pageId}/recapture`

```json
{
  "devices": ["desktop-1440"],
  "engines": ["chromium"],
  "captureTypes": ["full-page"],
  "readiness": "load",
  "delayMs": 400
}
```

Creates real `capture_tasks` rows and enqueues one `page-capture` job each (idempotency key `page-capture:{taskId}`). `202` → `{ "page", "tasks": […], "jobIds": […], "config": {…} }`.

Errors: `400` no valid device/engine/capture type, or the request would exceed `MAX_CAPTURES_PER_SCAN` (the message shows the arithmetic) · `403`/`404` ownership.

---

## 6. Screenshots and comparison

### `GET /api/screenshots/{id}`

`200` → `{ "screenshot", "object": { "present": true, "bytes": 812345, "decoded": { "format": "png", "width", "height" } }, "sections": […], "expiresAt", "temporary", "saved" }`. Sections are included only for `kind: "capture"`.

### `PATCH /api/screenshots/{id}`

`{ "name"?: string, "saved"?: boolean }`. Setting `saved: true` clears the TTL; `saved: false` restores `expiresAt = now + SCREENSHOT_TTL_HOURS`. `200` → `{ "screenshot": {…} }`.

### `DELETE /api/screenshots/{id}`

`400` for a baseline capture that is not saved (baseline captures belong to the scan record — save it first, or delete the project). `200` → `{ "ok": true }`.

### `POST /api/screenshots/{id}`

Two actions:

```json
{ "action": "convert", "format": "webp" }
```

`201` → `{ "screenshot": { …new row, "url": "/api/screenshots/{newId}/image" }, "bytes": 214553 }`. `400` for an unsupported format (`png|jpeg|webp|avif`).

```json
{ "action": "region", "region": { "x": 120, "y": 340, "width": 800, "height": 420 } }
```

`202` → `{ "jobId": "…", "status": "queued" }`. Region is in **CSS pixels**; the job multiplies by the capture's device scale factor. `400` when non-numeric, negative or smaller than 4×4. The crop appears as a new screenshot when the job completes.

### `GET /api/screenshots/{id}/image?thumb=1`

Streams bytes to the owner only. Headers: `content-type` from the stored format, `cache-control: private, no-store, max-age=0, must-revalidate`, `x-robots-tag: noindex, nofollow`, `etag` from the checksum, `x-veyra-kind`, `x-veyra-dimensions`. `404` when the object has been purged (the message says the TTL may have expired).

### `GET /api/screenshots/{id}/download?format=jpeg`

`content-disposition: attachment; filename="…"`, name sanitised from the capture's title/device/kind. `400` unsupported format.

### `POST /api/compare`

```json
{ "aId": "…", "bId": "…", "masks": [{ "x": 0, "y": 0, "width": 200, "height": 40 }], "bands": true }
```

`200` →

```json
{
  "diffPercentage": 12.4, "changedPixels": 28734, "totalPixels": 231600,
  "identical": false, "dimensionMismatch": null, "maskedRegions": 1, "toleranceApplied": true,
  "artifacts": { "heatmap": "id", "overlay": "id", "side-by-side": "id" },
  "bands": [ { "index": 0, "y": 0, "height": 80, "diffPercentage": 0 } ],
  "conditions": {
    "a": { "device": "desktop-1440", "engine": "chromium", "viewport": "1440×900", "scale": 1, "dimensions": "1440×3120", "captureType": "full-page" },
    "b": { … },
    "matched": false
  }
}
```

`conditions.matched: false` means the two captures differ in device, engine, viewport, scale or capture type — the UI then warns that the diff includes those differences, not only design changes. Masks (≤20) suppress dynamic regions. `403` when either screenshot is not the caller's.

---

## 7. Audits and findings

### `POST /api/projects/{projectId}/audits`

```json
{ "pageId": "…", "scope": "page", "category": "typography", "devicePreset": "mobile-390", "sectionId": "…" }
```

`scope` ∈ `full-site | page | section | device | typography | colour | spacing | responsive | accessibility`.

`201` → `{ "audit": { "id", "status": "completed", "scope", "category", "summary", "aiEnhanced", "aiModel" }, "recommendations": […], "aiEnhanced": false }`

`400` when the page has no measured design profile (_"Profiles are produced during capture with section extraction enabled — re-run the scan."_), when `pageId` is missing, or when the scope is unknown. An audit never runs without a profile.

### `GET /api/projects/{projectId}/audits?pageId=&category=&priority=`

`200` → `{ "audits": […with finding counts…], "recommendations": […filtered…], "filters": { "scopes": […], … }, "counts": { "total", "byPriority", "byCategory", "byStatus" } }`

### `PATCH /api/projects/{projectId}/recommendations/{recId}`

`{ "status": "accepted" }` — one of `open | accepted | rejected | dismissed | revisited`. `200` → `{ "recommendation": {…} }`. `400` for an unknown status. Accepted findings feed the redesign lab.

A recommendation object:

```json
{
  "id": "…",
  "auditId": "…",
  "pageId": "…",
  "sectionId": null,
  "category": "colour",
  "priority": "high",
  "description": "Body text contrast is 1.6:1 against the page background (WCAG AA requires 4.5:1).",
  "evidence": "Measured computed styles: text #CCCCCC on background #FFFFFF → 1.6:1.",
  "recommendation": "Darken the text colour or lighten the background…",
  "expectedBenefit": "Improved readability…; WCAG 2.2 AA compliance.",
  "affectedDevices": ["desktop-1440"],
  "confidence": 0.98,
  "confidenceBasis": "measured",
  "implementation": "Adjust the text token…; re-run the audit.",
  "previewAvailable": true,
  "status": "open",
  "createdAt": "…"
}
```

`confidenceBasis` is `measured` or `estimated` — the UI shows the label, and exports keep it.

---

## 8. Variations (redesign lab)

### `POST /api/projects/{projectId}/variations`

Create one:

```json
{ "pageId": "…", "name": "Dark editorial", "direction": "…", "rationale": "…", "deviceAssessment": "…" }
```

`400`/`500` with _"This page has no HTML snapshot yet — previews require a completed capture"_ when the page was never captured.

Or generate rule-based directions:

```json
{ "pageId": "…", "generateAlternatives": true }
```

`201` → `{ "variations": […], "basis": "rule-based (derived from measured profile values — not AI-generated)", "availableDirections": [{ "name", "direction", "rationale", "operations": 4 }] }`. `400` when no profile exists.

### `GET /api/projects/{projectId}/variations`

`200` → `{ "variations": [ { …, "operationCount": 3, "appliedCount": 2 } ] }`

### `GET /api/variations/{id}`

`200` → `{ "variation", "operations": […all…], "applied": […order ≤ undoPointer…], "undone": […], "css": "…", "designTokens": {…}, "page": {…}, "baselineCaptures": […], "preview": {…} | null, "fidelity": "Isolated preview rendered from a captured HTML snapshot…" }`

### `PATCH /api/variations/{id}`

`{ "name"? , "direction"?, "rationale"?, "duplicate": true? }` — `duplicate: true` copies the variation and its operations (`201`).

### `DELETE /api/variations/{id}`

Removes the preview object and the variation. `200` → `{ "ok": true }`.

### `POST /api/variations/{id}/operations`

```json
{
  "operations": [
    { "operation": "set_background", "target": "hero", "changes": { "backgroundColor": "#101310" }, "reason": "…" },
    { "operation": "set_spacing", "target": "hero", "changes": { "padding": 48 } }
  ],
  "devicePreset": "desktop-1440",
  "render": true
}
```

≤20 operations per request. `render: false` skips the preview job.

`200` → `{ "variation", "applied": […], "rejected": [{ "operation": {…}, "error": "Invalid colour value for color: …" }], "css": "…", "designTokens": {…}, "previewJobQueued": true }`. Returns `400` when **nothing** was applied; a partially successful batch is `200` with a non-empty `rejected` list.

Operation vocabulary (10 style operations): `set_color`, `set_background`, `set_font`, `set_typography`, `set_spacing`, `set_border_radius`, `set_shadow`, `set_layout`, `set_alignment`, `set_container_width`. The 4 control operations (`create_variation`, `compare_variations`, `undo_change`, `redo_change`) are refused here with a message naming the dedicated endpoint.

### `POST /api/variations/{id}/history`

`{ "action": "undo" }` · `{ "action": "redo" }` · `{ "action": "restore", "order": 3 }`
`200` → `{ "variation", "operations", "applied", "undone", "canUndo", "canRedo", "previewRequeued": true }`
`400` when there is nothing to undo/redo, `order` is not a non-negative integer, or it exceeds the recorded history.

Applying a new operation after an undo **discards the redo branch** — documented behaviour, recorded in the audit log.

### `POST /api/variations/{id}/preview`

`{ "devicePreset": "desktop-1440" }`, `maxDuration: 60`.
`200` → `{ "preview": { "id", "width", "height", "kind": "preview", … }, "variation": {…} }`
`502` → `{ "error": "Preview rendering failed. No change has been visually confirmed.", "detail": "…", "variation": {…} }` — the honest failure contract; the operations remain applied, the visual confirmation is not claimed.
`400` for an unknown device preset (the message lists the valid ids).

### `GET /api/variations/{id}/css`

`text/css` with a provenance header comment and the generated `!important` overrides for operations at or below the undo pointer.

---

## 9. Assistant and AI

### `GET /api/assistant?projectId=…`

`200` → `{ "conversationId", "messages": […last 60…], "ai": { "configured", "routing", "providers" }, "engine": { "mode": "model" | "local-parser" } }`

### `POST /api/assistant`

```json
{
  "projectId": "…",
  "pageId": "…",
  "sectionId": "…",
  "devicePreset": "desktop-1440",
  "variationId": "…",
  "instruction": "Make the hero background dark green and increase the padding."
}
```

Instruction ≤2000 chars. `pageId`, `variationId` and `sectionId` are each verified to belong to the project.

`200` →

```json
{
  "conversationId": "…", "userMessage": {…}, "assistantMessage": {…},
  "reply": "Applied 2 operation(s)…",
  "operationsApplied": [ { "operation": "set_background", "target": "hero", "changes": {…}, "reason": "…" } ],
  "operationsRejected": [ { "operation": {…}, "error": "…" } ],
  "clarification": null,
  "variationId": "…",
  "preview": { "rendered": true, "screenshotId": "…", "error": null },
  "engine": { "mode": "model", "provider": "openrouter", "model": "openai/gpt-4o-mini", "skills": ["impeccable", "taste"] }
}
```

Errors: `400` missing project/instruction, instruction too long, section not on the page · `403` page or variation belongs to another project · `404` unknown project/page/variation · `429` >20 turns/min · `503` `code: "ai-unavailable"` when a provider is configured but every attempt failed.

### `GET /api/ai/status`

`200` → `{ "configured", "engine", "routing": { "vision", "text", "structured", "specialised" }, "providers": [{ "id", "name", "circuitOpen", "models": [{ "id", "capabilities" }] }], "disclosure": "…" }`. Unauthenticated by design so the UI can explain capability before sign-in.

---

## 10. Exports and assets

### `POST /api/projects/{projectId}/exports`

```json
{
  "exportType": "zip", // markdown | json | css | pdf | zip | png | jpeg | webp | avif
  "scanId": "…",
  "pageId": "…",
  "variationId": "…",
  "screenshotIds": ["…"],
  "format": "webp", // image types
  "agent": "opencode", // generic | opencode | codex | claude-code
  "includeScreenshots": true
}
```

≤60 screenshots per export. `scanId`/`variationId` must belong to the project.

`202` → `{ "export": { "id", "status": "pending", … }, "downloadUrl": "/api/exports/{id}/download" }`

### `GET /api/projects/{projectId}/exports`

`200` → `{ "exports": […], "supportedTypes": […], "agents": […], "ttlHours": 72 }`

### `GET /api/exports/{id}`

`200` → `{ "export": {…}, "downloadUrl": "…" | null, "object": { "present": true, "bytes": 182345 }, "expiresAt": "…", "expired": false }`

### `GET /api/exports/{id}/download`

`200` with `content-disposition: attachment`. `409` while `pending` (with the reason) · `410 Gone` after expiry · `404` if the object is missing · `403` for another owner.

A failed export keeps `status: "failed"` and the verbatim `error` — e.g. _"No screenshots in this selection to export"_.

### `GET /api/projects/{projectId}/assets` · `POST` the same path

```json
{ "screenshotId": "…", "name": "hero-baseline" }
```

`201` → `{ "asset": { "id", "assetType": "screenshot/capture", "metadata": { "bytes", "width", "height", "devicePreset", "pageUrl", "screenshotId" }, … }, "screenshot": { "saved": true, "temporary": false, "expiresAt": null } }`

This is the only path that persists a capture beyond its TTL, and it **copies** the object to `assets/{projectId}/{assetId}.{ext}` so deleting the scan cannot remove saved work. `400` when the screenshot does not belong to the project.

### `DELETE /api/assets/{id}` → `200` `{ "ok": true }`

---

## 11. Operations endpoints

### `GET /api/health?engines=1`

```json
{
  "status": "ok", "version": "1.0.0", "environment": "production",
  "uptimeSeconds": 812, "timestamp": "…",
  "checks": {
    "storage": { "ok": true, "ms": 1 },
    "database": { "ok": true, "detail": "backend=file", "ms": 0 },
    "browsers": { "ok": true, "detail": "chromium:available firefox:unavailable webkit:unavailable", "ms": 2140 }
  },
  "queue": { "maxConcurrency": 2, "running": 0, "waiting": 0, "redisConfigured": false, "mode": "in-process" },
  "ai": { "configured": false, "providers": [], "routing": { … } }
}
```

`503` with the same body when a check fails (`status: "degraded"`). Browser probing only runs with `?engines=1` or `HEALTH_PROBE_BROWSER=1`.

### `GET /api/ready`

`200` `{ "ready": true }` · `503` `{ "ready": false, "reason": "…" }`. Verifies storage writability and a database read.

### `GET /api/meta?engines=1`

Reference data for clients: `devices` (13), `browserProfiles`, `engines`, `defaultScanConfig`, `limits`, `operations` (14), `exportFormats`, `exportTypes`, `skills` (64, guidance omitted), `system` (`store`, `supabaseConfigured`, `auth`, `queue`, `ai`).

### `GET /api/usage`

`200` → `{ "ai": { "configured", "requests", "units", "estimatedCost", "currency", "byProvider": […], "recent": […] }, "scanning": { "projects", "scans", "captured", "failed", "blocked", "activeScans": […] }, "storage": { "temporaryScreenshots", "savedScreenshots", "temporaryTtlHours" }, "limits": {…}, "queue": {…}, "note": "Free tiers have real ceilings…" }`

### `GET /api/jobs/{id}`

`200` → `{ "job": { "id", "type", "status", "attempts", "maxAttempts", "priority", "scanId", "projectId", "createdAt", "updatedAt", "error" } }`. Statuses: `queued | processing | completed | failed | dead`.

### `POST /api/admin/maintenance`

Requires header `x-veyra-maintenance-token: $VEYRA_MAINTENANCE_TOKEN`, or a caller whose email is in `VEYRA_ADMIN_EMAILS`. Runs the retention purge. `200` → `{ "ok": true, "removed": 12, "at": "…" }` · `403` otherwise (and the attempt is logged with the actor id).

---

## 12. Error model

```json
{ "error": "Human-readable reason", "code": "backpressure", "detail": "…" }
```

| Status | Meaning                                                                               |
| ------ | ------------------------------------------------------------------------------------- |
| `400`  | Validation failure — the message says which rule was broken                           |
| `401`  | No session (`{ "error": "Authentication required" }`)                                 |
| `403`  | Authenticated but not permitted (or the resource belongs to another project of yours) |
| `404`  | Unknown **or foreign** resource — deliberately indistinguishable                      |
| `409`  | Conflict (export not ready; duplicate state)                                          |
| `410`  | Gone (export expired)                                                                 |
| `429`  | Rate limit or scan backpressure, with `Retry-After`                                   |
| `500`  | Unexpected; logged with the request id. `detail` is included only outside production  |
| `502`  | A preview render failed (honest "not visually confirmed" contract)                    |
| `503`  | Dependency unavailable — `code: "ai-unavailable"`, or degraded health                 |

Internal messages are not leaked in production: a `500` returns "Request failed. The error has been logged." unless the message is itself a user-facing "not found"/"not authorised".

---

## 13. Rate limits

| Action                | Limit | Window     | Response                       |
| --------------------- | ----- | ---------- | ------------------------------ |
| Local sign-in         | 8     | 60 s       | `429`                          |
| Project creation      | 20    | 60 s       | `429`                          |
| Assistant turns       | 20    | 60 s       | `429`                          |
| Active scans per user | 2     | concurrent | `429` + `code: "backpressure"` |

Counters are per-process sliding windows keyed by `{userId}:{action}`. With multiple web replicas the effective limit is `N × limit` until Redis-backed counting is added (SCALING.md).

---

## 14. Client examples

```bash
# sign in (local mode) and keep the cookie
curl -c jar.txt -X POST localhost:3000/api/auth/local \
  -H 'content-type: application/json' \
  -d '{"email":"dev@veyra.local","password":"veyra-local-dev"}'

# create a project and queue a scan in one call
curl -b jar.txt -X POST localhost:3000/api/projects \
  -H 'content-type: application/json' \
  -d '{"name":"Marketing site","url":"https://example.com","config":{"maxPages":5,"devices":["desktop-1440","mobile-390"]}}'

# poll the scan
curl -b jar.txt localhost:3000/api/scans/$SCAN_ID | jq '.scan.status, .scan.progress'

# run an audit
curl -b jar.txt -X POST localhost:3000/api/projects/$PROJECT/audits \
  -H 'content-type: application/json' -d "{\"pageId\":\"$PAGE_ID\",\"scope\":\"page\"}"

# apply a validated operation and render the preview
curl -b jar.txt -X POST localhost:3000/api/variations/$VARIATION/operations \
  -H 'content-type: application/json' \
  -d '{"operations":[{"operation":"set_background","target":"hero","changes":{"backgroundColor":"#101310"}}],"devicePreset":"desktop-1440"}'

# export a ZIP handoff for a coding agent, then download it
curl -b jar.txt -X POST localhost:3000/api/projects/$PROJECT/exports \
  -H 'content-type: application/json' -d '{"exportType":"zip","agent":"opencode","variationId":"'"$VARIATION"'"}'
curl -b jar.txt -OJ localhost:3000/api/exports/$EXPORT/download
```

```ts
// Browser client
const res = await fetch('/api/projects', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  credentials: 'include',
  body: JSON.stringify({ name: 'Marketing site', url: 'https://example.com' }),
});
const { project, scan } = await res.json();
if (scan?.error) console.warn(`project created, scan refused: ${scan.error} (${scan.code})`);
```
