# Scaling

What Veyra costs to run, where it breaks, and what to do about each ceiling. Free-first is a design constraint, not a marketing phrase: the default topology runs on one container with no paid services, and every limit below is enforced in code and reported when hit.

- [1. Load model](#1-load-model)
- [2. Topologies](#2-topologies)
- [3. Queue and backpressure](#3-queue-and-backpressure)
- [4. Browser capacity — the real constraint](#4-browser-capacity--the-real-constraint)
- [5. Storage growth and retention](#5-storage-growth-and-retention)
- [6. Database scaling](#6-database-scaling)
- [7. Caching](#7-caching)
- [8. AI cost and throughput](#8-ai-cost-and-throughput)
- [9. Rate limits and multi-replica correctness](#9-rate-limits-and-multi-replica-correctness)
- [10. Autoscaling](#10-autoscaling)
- [11. Observability for scaling decisions](#11-observability-for-scaling-decisions)
- [12. Failure and recovery](#12-failure-and-recovery)
- [13. Capacity planning worksheet](#13-capacity-planning-worksheet)
- [14. Known ceilings](#14-known-ceilings)

---

## 1. Load model

Veyra's load is **bursty and asymmetric**. A single user action (start a scan) can generate dozens of long-running browser renders, while the rest of the traffic is cheap JSON reads.

Per scan of a small marketing site (5 pages, 2 device presets, 1 engine, full-page only):

| Work                                 | Count                           | Typical cost                                             |
| ------------------------------------ | ------------------------------- | -------------------------------------------------------- |
| HTTP fetches (robots, sitemap, seed) | 3–8                             | 50–500 ms each                                           |
| Browser renders                      | 10                              | 1–4 s, 350–800 MB peak each                              |
| Section/profile evaluations          | 5 (once per page)               | 50–300 ms                                                |
| PNG objects written                  | 10 captures + ~40 section crops | 0.3–3 MB per capture                                     |
| Thumbnails                           | 10                              | 20–60 ms                                                 |
| Audit                                | 5                               | <20 ms deterministic; +2–8 s if a model writes narrative |
| UI polling                           | ~2 req/s per open scan view     | trivial                                                  |

The ratio that matters: **one API request can create ten browser renders.** That is why capture work is queued rather than executed inline, and why the browser tier scales separately from the web tier.

---

## 2. Topologies

### T0 — Single process (default, zero infrastructure)

```
next dev / next start  ──▶  in-process queue  ──▶  Chromium
                        └─▶ .data/veyra.json + .data/storage
```

- No Postgres, no Redis, no object store, no AI provider.
- Concurrency bounded by `WORKER_CONCURRENCY` (default 2).
- Suitable for: local development, a single-operator demo, an internal tool for a handful of people.
- Hard limits: single writer to the JSON store; jobs do not survive a restart; one replica.

### T1 — Web + worker, shared Postgres and Redis

```
LB ─▶ web ×N ─┬─▶ Postgres (RLS)
              ├─▶ Redis (BullMQ)  ◀─ worker ×M ─▶ Chromium
              └─▶ Object storage  ◀───────────────┘
```

- Set `DATABASE_URL`/Supabase env + `REDIS_URL`.
- Web replicas are stateless; workers scale on queue depth.
- This is the intended production shape; locally it is `npm run worker` against the same store (DEPLOYMENT.md §4).

### T2 — Managed serverless web + container workers

```
Vercel (web, route handlers)  ─▶ Supabase (Postgres + Storage)
                              └─▶ Redis (Upstash)  ◀─ Fly/ECS workers ×M
```

- Vercel function `maxDuration` bounds inline work; everything heavy is queued for the workers.
- Object bytes live in a private Supabase Storage bucket (`src/lib/storage.ts`); the same five functions also serve local disk, and an S3/R2 backend would be a drop-in swap of that one module.
- The web tier must not launch Chromium on a serverless platform with a read-only filesystem; captures belong to the worker.

Migration between topologies is configuration, not code: the `Store` interface and the job contract are identical in all three.

---

## 3. Queue and backpressure

Eight job types, all dispatched through one function:

```
scan-discovery → page-capture (×N) → section-extraction → image-processing
                → visual-comparison → ai-analysis → design-preview → export-generation
```

**Priorities** (lower runs first): scan-discovery 3 · page-capture and design-preview 4–5 · section/image work 5 · export-generation 7. A user waiting on a preview is served before a background export.

**Idempotency.** Every job carries a deterministic key (`scan-discovery:{scanId}`, `page-capture:{taskId}`, `export:{exportId}`, `design-preview:{variationId}:r{revision}`). The key is unique in the schema, and `enqueueJob` returns the existing job when one is in flight or completed, re-queues it when it previously failed or died. Duplicate requests therefore cannot produce duplicate captures — this is what makes at-least-once delivery safe.

**Retries.** Exponential backoff `min(30s, 1s·2^attempts)` plus up to 500 ms jitter; `maxAttempts` is 2 for captures and discovery, 3 by default, 2 for exports. After that the job goes `dead` with its last error preserved.

**Backpressure applied at the edge, not in the queue:**

| Control                           | Value                | Behaviour when exceeded                                                                      |
| --------------------------------- | -------------------- | -------------------------------------------------------------------------------------------- |
| Active scans per user             | 2                    | `429` + `code: "backpressure"` + `Retry-After`; the scan is not created                      |
| Pages per scan                    | 40                   | config clamped; `limitReached` + a note; the scan is reported partial                        |
| Captures per scan                 | 240                  | task expansion stops; `limitReached` set; recapture refused with the arithmetic in the error |
| Devices / engines / capture types | 8 / 3 / 2            | clamped by `mergeConfig`                                                                     |
| Concurrent renders per process    | `WORKER_CONCURRENCY` | additional jobs wait on the gate                                                             |
| Request body                      | 512 KB               | `400` before parsing                                                                         |
| Image bytes / dimension           | 25 MB / 20 000 px    | rejected by `inspectImage`                                                                   |
| Screenshots per export            | 60                   | `400`                                                                                        |
| Masks per comparison              | 20                   | `400`                                                                                        |

The design choice: **refuse early with a reason** rather than accept unbounded work and degrade everyone. Every refusal is visible in the UI with the ceiling that caused it.

---

## 4. Browser capacity — the real constraint

Memory, not CPU, is usually the wall.

| Metric                                 | Approximate                     |
| -------------------------------------- | ------------------------------- |
| Chromium resident (idle, one instance) | 150–250 MB                      |
| Per concurrent page render             | +200–600 MB (long pages higher) |
| Per full-page PNG buffer before write  | 0.5–3 MB                        |
| sharp peak during compare/convert      | +50–150 MB                      |

Sizing rules that follow from this:

- `WORKER_CONCURRENCY = floor((container memory − 400 MB) / 500 MB)`. A 2 GB worker → 2–3 concurrent renders (compose sets `memory: 2g` and concurrency 2).
- Scale **out** (more worker replicas) rather than up beyond ~4 concurrent renders per process; a single crashed browser takes down every in-flight render in that process.
- One browser instance per process, a fresh page per capture. Restart the worker periodically (or on a memory high-water mark) to reclaim fragmentation.
- `/dev/shm` matters: give containers ≥1 GB shared memory or add `--disable-dev-shm-usage`.

Firefox and WebKit are not implemented in this build (BROWSER-ENGINE.md §12). Adding them roughly doubles the image size and adds a second runtime to capacity-plan.

---

## 5. Storage growth and retention

Bytes dominate cost. With the defaults (24 h capture TTL, 72 h export TTL):

| Artefact                        | Typical size | Lifetime                    |
| ------------------------------- | ------------ | --------------------------- |
| Full-page capture PNG (desktop) | 0.5–3 MB     | 24 h unless saved           |
| Mobile capture PNG              | 0.2–1 MB     | 24 h unless saved           |
| Thumbnail (480 px webp)         | 15–60 KB     | with its capture            |
| Section crop                    | 30–400 KB    | 24 h                        |
| Comparison set (3 artefacts)    | 1–6 MB       | 24 h                        |
| Isolated preview                | 0.5–2 MB     | retained with the variation |
| HTML snapshot                   | 50 KB–2 MB   | retained with the page      |
| Export (md/json/css)            | 5–200 KB     | 72 h                        |
| Export (zip with images)        | 2–40 MB      | 72 h                        |
| PDF report                      | 0.5–5 MB     | 72 h                        |

A single 10-page × 2-device scan therefore writes roughly **30–120 MB of temporary bytes** and settles at ~0 after the TTL, plus whatever the operator explicitly saves.

Controls:

- `purgeTemporaryAssets()` deletes objects **and** rows; it runs on the worker heartbeat (`MAINTENANCE_INTERVAL_MS`, default 30 min) and via `POST /api/admin/maintenance`.
- `screenshots_expiry_idx` is a partial index (`WHERE temporary AND NOT saved`), so the purge query never scans saved rows.
- Postgres has `purge_expired_screenshots()` as a database-side safety net.
- Saving is an explicit consent action that copies the object to a permanent prefix, so a purge cannot delete work the operator kept.
- Deleting a project removes its objects (`deleteObject` per screenshot/export, `deletePrefix` available for a namespace) before the rows.

Cost lever, in order of impact: reduce device presets per scan → reduce `SCREENSHOT_TTL_HOURS` → disable thumbnails → cap `MAX_CAPTURES_PER_SCAN`.

---

## 6. Database scaling

The schema is written for the access patterns the app actually uses (DATABASE.md §5). Growth order and the response to each:

1. **`screenshots`, `capture_tasks`** — the volume tables. Partition by `created_at` month once a single scan's rows dominate; archive or drop partitions older than the retention window. The partial expiry index keeps purges cheap.
2. **`jobs`** — high churn. Delete `completed`/`dead` rows older than ~7 days on a schedule; `jobs_queue_idx (status, priority, created_at)` keeps the worker poll fast regardless of table size.
3. **`audit_logs`, `usage_events`** — append-only. Aggregate into daily rollups for the usage UI and keep raw rows for a bounded window.
4. **`html_snapshots`** — the widest rows. If snapshot volume becomes a cost driver, move the text to object storage; `saveHtmlSnapshot`/`getHtmlSnapshot` are the only call sites.
5. **Read replicas** — the app's reads are owner-scoped point/list queries; a replica handles dashboard and list traffic with no query changes.

Connection management: the Supabase JS client pools over REST, so there is no per-replica connection explosion. If you move to `pg`, add PgBouncer and keep the pool below the instance's connection ceiling.

The file backend does **not** scale: one writer, whole-document writes, in-process cache. It is a development runtime, and `SCALING` guidance for production always assumes Postgres.

---

## 7. Caching

| Layer                        | Policy                                                 | Why                                                                        |
| ---------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `/api/*`                     | `no-store`                                             | Ownership-scoped, mutable data                                             |
| Screenshot / export bytes    | `private, no-store` + `ETag` from the SHA-256 checksum | Never in a shared cache; conditional requests still cheap                  |
| `/_next/static`              | `public, max-age=31536000, immutable`                  | Content-hashed build assets                                                |
| Marketing pages              | static/ISR-eligible                                    | No user data                                                               |
| `/docs/*`                    | `force-dynamic`                                        | Rendered from repository files at request time so the docs are never stale |
| `GET /api/meta`              | `no-store`                                             | Engine availability is probed, and must reflect reality                    |
| Reference data in the client | React state per view                                   | Devices, operations and skills are static imports, not fetches             |

Deliberate absence: there is **no CDN in front of artefacts**, because every artefact is another user's evidence until proven otherwise. If you add one, it must be private-cache with per-user keys and short TTLs, and the `no-store` headers must not be overridden.

Browser-side caching of images is intentionally revalidated (ETag) so a purged capture shows its expired state instead of a stale image.

---

## 8. AI cost and throughput

Cost is bounded by the number of calls, which is bounded by the actions that make calls:

| Action                   | Calls          | Notes                                          |
| ------------------------ | -------------- | ---------------------------------------------- |
| Audit narrative          | 1 per audit    | Findings themselves are deterministic and free |
| Assistant turn           | 1 (structured) | May include an image for vision critique       |
| Rule-based directions    | **0**          | Pure functions over the measured profile       |
| Capture, compare, export | **0**          | No model involvement                           |

Controls that exist today: `VEYRA_AI_TIMEOUT_MS`, `maxRetries` (2), a per-provider circuit breaker (3 failures → 120 s cooldown), 20 assistant turns/user/min, and `usage_events` accounting surfaced at `/settings/usage`.

Controls that do **not** exist yet (see §14): a hard per-user token budget, response caching, and a shared breaker across replicas. Until a budget gate lands, the practical ceiling is the assistant rate limit — 20 turns/min/user at ~1.5k tokens per turn is roughly 43 M tokens/day/user in the pathological case. If you expose Veyra to many users, add the budget gate before you add users.

Cheap-by-default routing: send narrative work to an inexpensive `text` model and reserve `vision` for captures where an image genuinely adds information.

---

## 9. Rate limits and multi-replica correctness

`src/lib/api.ts` keeps sliding-window counters in a `Map` keyed by `{userId}:{action}`, capped at 5 000 tracked windows with expired-entry eviction.

**This is per-process.** With `N` web replicas the effective limit is `N × limit`. Consequences and the fix:

| Concern             | Today                                                                     | Correct fix                                                         |
| ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Sign-in brute force | 8/min per replica                                                         | Redis `INCR`+`EXPIRE` (or Upstash Ratelimit) shared across replicas |
| Assistant spend     | 20/min per replica                                                        | shared counter + a token budget                                     |
| Scan backpressure   | **correct** — counted from persisted scan rows, not memory                | none needed                                                         |
| Queue concurrency   | **correct** — workers claim jobs by writing `processing` before executing | none needed                                                         |

Note the distinction: the controls that matter most for correctness and cost (active scans, capture ceilings, job claiming, idempotency) are backed by **persisted state**, so they hold across replicas today. Only the abuse-rate counters are per-process.

---

## 10. Autoscaling

**Web tier** — scale on request latency and CPU. It does no browser work in T1/T2, so it behaves like an ordinary stateless API.

**Worker tier** — scale on queue depth and age, not CPU:

```
desired = clamp(ceil(queued_jobs / renders_per_replica), min, max)
scale-up   when queued > 2 × replicas × WORKER_CONCURRENCY for 60 s
scale-down when queued == 0 for 10 min (drain first: SIGTERM waits up to 30 s for in-flight renders)
```

The worker handles `SIGTERM`/`SIGINT`: it stops polling, waits up to 30 s for in-flight jobs, closes the browser and exits. The web process uses the same primitive — `waitForQueueIdle(timeoutMs)` from `src/lib/queue.ts` awaits every background execution and every scheduled retry, and `queueStats().inFlight` reports the count (surfaced on `/api/health`), so a deploy can drain instead of dropping work mid-write. Jobs still running at the deadline remain `processing` in the store; on boot the worker's poll picks up `queued` rows, and a reaper should reset stale `processing` rows (see §14).

Cold start: a worker replica needs the Chromium libraries present in the image (they are) and pays 1–3 s for the first browser launch. Warm replicas absorb bursts far better than cold ones — keep `min ≥ 1` if scan latency matters.

---

## 11. Observability for scaling decisions

| Signal                                                                | Source                                   | Use                                          |
| --------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| `queue.running`, `queue.waiting`, `maxConcurrency`, `redisConfigured` | `/api/health`, `/api/usage`, `/api/meta` | Autoscaling input                            |
| Dependency checks with per-check `ms`                                 | `/api/health`                            | Storage or DB latency regressions            |
| Engine availability + version                                         | `/api/meta?engines=1`                    | Detect a broken worker image immediately     |
| Scan progress counters                                                | `GET /api/scans/{id}`                    | Per-scan throughput, failure and block rates |
| Job attempts, status, error                                           | `jobs` table, `/api/jobs/{id}`           | Retry storms, dead-letter growth             |
| `usage_events`                                                        | `/settings/usage`                        | Model spend per user/provider                |
| Structured logs (`service`, `message`, `latencyMs`, `tokens`)         | stdout JSON                              | Aggregation in any log backend               |
| `x-request-id`                                                        | request proxy                            | Trace one request across logs                |

Alert on: dead-lettered jobs > 0, `queue.waiting` sustained > 0, engine probe `available: false`, health `status: "degraded"`, worker memory > 80 % of limit, purge removed count suddenly 0 (retention not running).

---

## 12. Failure and recovery

| Failure                    | Effect                                                         | Recovery                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser crashes mid-render | In-flight tasks fail with the recorded error                   | Retried up to `maxAttempts`, then dead-lettered; the scan is marked failed with a summary                                                      |
| Worker killed              | Jobs stay `processing`                                         | A reaper should reset `processing` rows older than the job timeout to `queued`; until then they are visible in `jobs` with their attempt count |
| Web replica restart (T0)   | In-process queue lost mid-flight                               | Job rows survive; the worker/poll re-picks `queued` rows. In-flight executions are lost — this is the documented cost of T0                    |
| Postgres unavailable       | `database` health check fails → `503` degraded                 | Reads/writes fail loudly; no partial state is written silently                                                                                 |
| Object storage full        | `storage` health check fails                                   | Captures fail with the write error; the scan reports it                                                                                        |
| AI provider down           | `503 ai-unavailable`; assistant falls back to the local parser | Circuit opens after 3 failures; recovers automatically after cooldown                                                                          |
| Redis down (T1)            | Enqueue path degrades to persisted `jobs` rows                 | Workers keep polling the table; throughput drops, correctness holds                                                                            |
| Target site slow/hanging   | Navigation timeout → failed task                               | Recorded per task; the scan completes with `failed > 0` rather than hanging                                                                    |

The invariant across all of these: **state is never silently lost or faked.** A failure produces a row with a reason, a health-check flag, or a log line — and the UI surfaces it.

---

## 13. Capacity planning worksheet

Inputs: `U` = concurrent operators, `S` = scans per operator per day, `P` = pages per scan, `D` = device presets, `E` = engines, `R` = seconds per render.

```
renders/day      = U × S × P × D × E
renders/hour     = renders/day ÷ active_hours            (assume 8)
worker replicas  = ceil(renders/hour × R ÷ 3600 ÷ WORKER_CONCURRENCY)
worker memory    = replicas × (400 MB + 500 MB × WORKER_CONCURRENCY)
storage/day      = renders/day × ~1.5 MB  (temporary; ~0 after TTL)
                 + saved assets + exports (bounded by TTL)
AI tokens/day    = U × (audits + assistant turns) × ~1.5 k
```

Example — 5 operators, 4 scans/day, 8 pages, 2 devices, 1 engine, 3 s per render, 8 active hours:

```
renders/day     = 5 × 4 × 8 × 2 × 1 = 320
renders/hour    = 40
replicas        = ceil(40 × 3 ÷ 3600 ÷ 2) = 1   (keep 2 for headroom + drain)
worker memory   = 2 × 1.4 GB ≈ 2.8 GB
temporary bytes = ~480 MB/day, purged within 24 h
```

That is a 2-replica worker fleet and a single small Postgres — comfortably inside free-tier limits for a small team, which is the point of the default ceilings.

---

## 14. Known ceilings

Stated because an unstated ceiling becomes an incident:

1. **File store is single-writer.** T0 cannot run more than one process against the same `.data` directory. Use Postgres for anything shared.
2. **In-process queue loses in-flight work on restart.** Rows survive; executions do not. Redis/BullMQ removes this.
3. **No stale-`processing` reaper.** A killed worker leaves rows in `processing` until something resets them. The worker claims jobs but nothing reclaims them yet.
4. **Rate limits are per-process.** Abuse counters weaken linearly with replica count (§9).
5. **Circuit breaker is per-process.** Each replica learns about a failing provider independently.
6. **No hard AI budget gate.** Usage is measured and reported, not capped (§8).
7. **No response caching for AI narratives.** Identical audits re-run the model.
8. **Object storage has a remote adapter (Supabase Storage); local disk is the fallback.** With `SUPABASE_STORAGE_BUCKET` set, artefacts are shared across instances and durable, and `/api/health` reports `ephemeralArtefacts:false`. Without it they land in `/tmp/veyra` (`src/lib/runtime.ts`), per-instance and wiped between invocations — reported in `warnings`. The remote backend is verified by `tests/storage-remote.it.test.ts` and the live `/api/health` probe; `deletePrefix` lists and removes recursively in batches of 1000.
9. **No stitched capture for very tall pages.** Height is bounded by the renderer's texture limit; beyond it the capture is marked partial.
10. **Postgres partitioning and archival are not implemented.** The schema anticipates them (indexes on `created_at`, partial expiry index) but no partitioning exists yet.
11. **Single-region.** No cross-region replication or latency-based routing; artefacts are served from wherever they were written.
