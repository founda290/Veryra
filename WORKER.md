# Browser worker — the free, no-Docker path

The Vercel web tier cannot run a browser: a serverless function has no Chromium
and a read-only filesystem, so `probeEngines()` reports `browserPossibleOnHost:
false` and capture/preview/comparison jobs are written to the Postgres `jobs`
table and wait. **Something has to drain that queue.** The supported production
answer in `DEPLOYMENT.md` §4 is the Docker worker image — but if you have no
Docker, no container host and no card, that is not available to you.

This document is the zero-cost alternative that _is_: run the same
`workers/browser-worker.ts` on a **GitHub-hosted Actions runner** for this public
repository. Standard runners are free and unmetered on public repos, need no card
and no Docker daemon, and — critically — they **can** launch Chromium. The `browser`
job in `.github/workflows/ci.yml` already proves it: it boots `@sparticuz/chromium`
on `ubuntu-latest` and drives the entire pipeline green (scan → capture → sections
→ profile → audit → recommendations → exports → download). The worker is that same
runner executing that same code against the real queue instead of a fixture.

---

## 1. Why GitHub Actions and not a free PaaS

Every "free tier" PaaS was checked against three hard requirements: **$0 with no
card**, **background/cron execution** (not just a web service), and **a real
Chromium** (not a Deno/edge sandbox). None of the popular ones clears all three:

| Option                           | Free background worker?                                                                                                                                               | Card-less?              | Chromium?                         | Verdict               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------- | --------------------- |
| **GitHub Actions (public repo)** | ✅ `schedule` + `workflow_dispatch`, unmetered                                                                                                                        | ✅                      | ✅ proven by the CI `browser` job | **Use this**          |
| Render                           | ❌ free tier is static/web/Postgres/Key-Value only; **workers and cron need a paid plan**; free web services sleep after 15 min (~47 s cold start), 512 MB / 0.1 vCPU | ❌ compute needs a card | ⚠️                                | No                    |
| Railway                          | ⚠️ ~$1/mo credit, 1 project / 3 services, **cron only during the 30-day trial**, then $5/mo Hobby                                                                     | ⚠️ trial only           | ⚠️                                | No (not durable-free) |
| Fly.io                           | ❌ **no free tier in 2026** — 2 VM-hours or a 7-day trial, card required to continue                                                                                  | ❌                      | ✅                                | No                    |
| Koyeb                            | ❌ no free web service for new users (Pro $29/mo)                                                                                                                     | ❌                      | ⚠️                                | No                    |
| Supabase Edge Functions          | ✅ free                                                                                                                                                               | ✅                      | ❌ **Deno runtime, no Chromium**  | No (can't render)     |

GitHub Actions is the only option that is genuinely $0, card-less, long-lived and
browser-capable. Its cost is **latency and cadence**, not money — see §5.

---

## 2. How it fits together

```
        Vercel web tier (veyra-theta-gray.vercel.app)
        ├─ queues capture/preview/compare/export jobs ──┐
        └─ serves artefacts straight from the bucket ◀──┼──┐
                                                         ▼   │
        Supabase project veyra (eu-west-2, free)            │
        ├─ Postgres `jobs` table  ◀── claims/updates ───────┤
        └─ Storage bucket veyra-artefacts ◀── writes PNG/ZIP ┤
                                                         ▲   │
        GitHub Actions runner (ubuntu-latest, free) ─────┘   │
        └─ npm run worker → Chromium capture ────────────────┘
```

The worker is **stateless**: it reads `queued` rows from Postgres, claims them
(`status='processing'`, `attempts++`), runs the real capture in Chromium, writes
the bytes to the shared bucket, and marks the row `completed` (or re-queues with
backoff, or dead-letters after `maxAttempts`). Because the bucket and the
database are remote (PR #4 and PR #5), the runner's own ephemeral disk does not
matter — the web tier serves whatever the worker wrote. That is exactly why the
remote object store had to land first: a worker that captured into runner-local
`/tmp` would produce bytes nobody could ever read.

---

## 3. Activation — one manual step

The workflow is `.github/workflows/worker.yml`. It needs the same three
repository secrets the live CI suites need:

```
NEXT_PUBLIC_SUPABASE_URL      = https://pczlchgagtyijadpbzqt.supabase.co
SUPABASE_SERVICE_ROLE_KEY     = <service-role key>      (server-only; never NEXT_PUBLIC_)
SUPABASE_STORAGE_BUCKET       = veyra-artefacts
```

Add them under **repo → Settings → Secrets and variables → Actions**. The token
in the environment that built this could **not** write them
(`HTTP 403: Resource not accessible by integration`), so this is the one thing an
admin must do. Until then the `worker` job — and the `postgres` and `storage` CI
jobs — **self-skip with a `::notice`** rather than failing a run they cannot do.
Adding the three secrets switches on all three at once.

Then either:

- **On demand:** repo → Actions → _Browser worker_ → **Run workflow**, optionally
  setting `minutes` (default 10). This is the low-effort path — drain whenever you
  have queued captures.
- **On a schedule:** it runs itself every 10 minutes from the default branch once
  the file is on `main`. No further action.

Each run posts a one-line summary (`Drained: N succeeded · M re-queued · K
dead-lettered`) to the job's step summary and uploads `.data/worker.log` as a
7-day artifact.

---

## 4. Operating it

- **Graceful stop.** The drain step runs the worker for its budget, then sends
  `SIGTERM`; the worker stops polling, waits up to 30 s for in-flight captures,
  closes the browser and exits 0. Job rows are never abandoned mid-write on a
  normal stop.
- **No pile-up.** A `concurrency` group serialises workers on the same queue, and
  `cancel-in-progress` is deliberately **false** — cancelling mid-capture would
  strand rows in `processing` (there is no stale-job reaper yet, §5), so an
  overlapping run waits its turn instead.
- **Knobs.** `WORKER_CONCURRENCY` (default 2 renders at a time), `minutes`
  (dispatch input), `WORKER_POLL_MS`, `MAINTENANCE_INTERVAL_MS` (the retention
  purge runs on this cadence too).
- **Security.** The service-role key lives only in secrets and is never echoed
  (the repo is public). `VEYRA_ALLOW_LOCALHOST=0`, so a shared runner is never
  pointed at its own loopback; capture targets were SSRF-validated when queued and
  are re-checked on execute. The runner is ephemeral and destroyed after the run.

---

## 5. Honest limits

This is a free tier; the price is latency and cadence, paid in these ways:

1. **Not real-time, not always-on.** A scheduled run starts on GitHub's cron, whose
   minimum interval is 5 minutes and which is **commonly delayed by minutes — or
   skipped entirely — under platform load**. GitHub only ever treats scheduled
   workflow times as approximate. A capture queued just after a run can wait for
   the next one.
2. **Gaps between runs.** Nothing drains the queue while no run is active. For a
   burst of scans, latency is bounded by the cron interval plus the queue, not by
   the worker's speed.
3. **Cold start every run.** Each run pays `npm ci` + worker boot (~1–2 min) before
   it drains anything. Short, frequent runs spend a larger fraction on setup.
4. **Bounded by the 6 h job cap.** A single GitHub job is cancelled at 6 hours; the
   workflow caps its own budget well under that (default ~9–10 min, max ~5.7 h on
   dispatch) and stops gracefully.
5. **Scheduled workflows auto-disable** on a repository with no activity for 60
   days; re-enable in the Actions tab. `workflow_dispatch` always works.
6. **No stale-`processing` reaper.** If a run is hard-killed (manual cancel, the
   6 h cap, a runner fault) rather than SIGTERM'd, any job it had claimed stays in
   `processing` and is not retried automatically. `SCALING.md` §14 tracks the
   reaper as a gap; until it exists, prefer graceful stops (the default) and
   re-queue stranded rows by hand if a run is force-cancelled.
7. **Free-plan shape.** 20 concurrent jobs per org on Free; larger/faster runners
   are never free. The repo must stay **public** for runners to be unmetered — if
   it goes private, Actions minutes become a metered, dollar-capped allowance and
   Chromium runs are minute-hungry.
8. **Single region, no autoscaling.** The worker runs where the runner is, with
   `WORKER_CONCURRENCY` as the only parallelism knob; there is no horizontal
   scale-out beyond running the workflow more often or raising concurrency.
9. **Ephemeral runner disk.** Anything not written to the bucket or Postgres is
   lost when the run ends. That is fine _because_ the remote object store exists;
   it would be a silent data loss without it.

---

## 6. When outgrow it

The moment cron latency stops being acceptable, the **same** `npm run worker`
runs unchanged in the Docker worker image, on a VM with a volume, or on
Fly/ECS/Cloud Run beside the web tier — `DEPLOYMENT.md` §4 and `SCALING.md` cover
that topology, including Redis-backed queues for horizontal scale. This workflow
is the zero-cost entry point that makes the product _work_ today, not the ceiling
it is meant to hit. The worker contract (Postgres `jobs` table, remote bucket) is
identical in both, so moving off Actions is a deployment change, not a code change.
