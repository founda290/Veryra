# Deployment

How to take Veyra from a checkout to a running service, what to verify at each step, and how to roll back. Free-first is the default assumption: every tier below can run on free plans, and the paid upgrades are marked.

- [1. Environments](#1-environments)
- [2. Prerequisites](#2-prerequisites)
- [3. Local production build](#3-local-production-build)
- [4. The browser worker without Docker](#4-the-browser-worker-without-docker)
- [5. Vercel + Supabase + worker](#5-vercel--supabase--worker)
- [6. Environment reference](#6-environment-reference)
- [7. Database migration](#7-database-migration)
- [8. Secrets handling](#8-secrets-handling)
- [9. CI/CD](#9-cicd)
- [10. Post-deploy verification](#10-post-deploy-verification)
- [11. Rollback](#11-rollback)
- [12. Operations runbook](#12-operations-runbook)
- [13. Current deployment status](#13-current-deployment-status)

---

## 1. Environments

| Environment   | Purpose                  | Persistence               | Auth                  | Browser                  | AI                    |
| ------------- | ------------------------ | ------------------------- | --------------------- | ------------------------ | --------------------- |
| `development` | Local iteration          | File store                | Local single identity | Chromium (if launchable) | none by default       |
| `staging`     | Pre-release verification | Postgres                  | Supabase              | Worker image, Chromium   | optional provider     |
| `production`  | Live                     | Postgres + object storage | Supabase              | Worker fleet             | provider with budgets |

Rules that differ by environment and are enforced in code:

- **Local auth is refused in production** unless `VEYRA_ALLOW_LOCAL_AUTH=1` is set explicitly (`localAuthAllowed()`).
- **`SESSION_SECRET` is required in production** — `createLocalSession()` throws rather than falling back to a development default.
- **`VEYRA_ALLOW_LOCALHOST=1` must never be set in production.** It widens the SSRF policy to loopback. The deployment checklist below includes verifying it is unset.
- **Non-80/443 ports are refused in production** by `assertUrlSafe`.
- Error responses include internal `detail` only when `NODE_ENV !== 'production'`.

---

## 2. Prerequisites

| Tool                       | Version                                    | Check                    |
| -------------------------- | ------------------------------------------ | ------------------------ |
| Node.js                    | ≥ 20 (22 used in development)              | `node -v`                |
| npm                        | ≥ 10                                       | `npm -v`                 |
| `psql`                     | only for the `DATABASE_URL` migration path | `psql --version`         |
| Chromium runtime libraries | only on bare-metal Linux hosts             | see BROWSER-ENGINE.md §9 |

```bash
git clone https://github.com/founda290/Veryra.git veyra && cd veyra
npm ci            # reproducible from package-lock.json
npm run typecheck && npm run lint && npm test
```

If `npm test` passes, the domain logic is sound on your machine. Browser-dependent behaviour is verified separately by `npm run smoke`.

---

## 3. Local production build

```bash
cp .env.example .env.local         # then edit
npm run build
npm start                          # http://localhost:3000
```

For a self-contained server bundle:

```bash
VEYRA_OUTPUT_STANDALONE=1 npm run build
node .next/standalone/server.js
```

Standalone output does **not** copy `.next/static`, `*.md` or `supabase/` — copy them beside `server.js` yourself when you ship the bundle somewhere else. The markdown files are read at request time by `/docs`, so a build without them renders the honest "not written yet" page.

---

## 4. The browser worker without Docker

There are no container images in this repository any more. The worker is plain Node — `npm run worker` — so it runs anywhere Node 20+ and Chromium's runtime libraries exist. Two supported shapes:

### 4.1 GitHub Actions worker (free, no infrastructure)

`.github/workflows/worker.yml` drains the capture queue on a GitHub-hosted runner: checkout → `npm ci` → Chromium runtime libraries → `npm run probe` (Chromium must launch) → `npm run worker` with `WORKER_MAX_RUNTIME_MS` so the run always terminates gracefully. Trigger it on demand with `gh workflow run worker.yml` — **or let the web app do it**: with `GITHUB_WORKER_TOKEN` (a token with `actions:write`) set on the deployment, every enqueue triggers a dispatch automatically (2-minute cooldown, best-effort; the queue is durable so a failed dispatch is retried by the next enqueue or poll). On a serverless host **no job is ever executed in-process** — a serverless function freezes when its response is sent, which previously killed in-flight work (dispatches never fired, scans froze in `discovering`); every job of every type stays `queued` for the worker, which drains them all. The scan-status poll also self-heals: it re-queues jobs whose process died mid-run and nudges the worker while a scan has work waiting. The workflow needs the repository secrets `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` and `SESSION_SECRET`, and it fails honestly with a `Missing secret` error when they are absent. `concurrency: veyra-worker` prevents overlapping drains.

### 4.2 Always-on worker on any VM

```bash
# on the VM (Debian/Ubuntu), once:
sudo apt-get install -y libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 \
  libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
  libgbm1 libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 fonts-liberation
git clone https://github.com/founda290/Veryra.git /opt/veyra && cd /opt/veyra
npm ci
cp .env.example .env.local   # same Supabase env as the web tier, plus WORKER_CONCURRENCY
npm run probe                # must print chromium: available
```

```ini
# /etc/systemd/system/veyra-worker.service
[Unit]
Description=Veyra browser worker
After=network-online.target

[Service]
WorkingDirectory=/opt/veyra
EnvironmentFile=/opt/veyra/.env.local
ExecStart=/usr/bin/npm run worker
Restart=always
RestartSec=5
MemoryMax=2G
User=veyra

[Install]
WantedBy=multi-user.target
```

`systemctl enable --now veyra-worker`; logs are JSON lines in `journalctl -u veyra-worker`. `MemoryMax=2G` with `WORKER_CONCURRENCY=2` follows the sizing rule in SCALING.md §4. On this shape the job state lives in Postgres and object bytes in Supabase Storage, so the worker's own disk needs nothing durable; a container host (Fly, Render, ECS) works the same way if you supply your own image built from this repo.

## 5. Vercel + Supabase + worker

The recommended free-first production shape.

### 5.1 Supabase

1. Create a project (Organisation → New project). _Free plan limit: two active projects per organisation — if creation returns `400`, either upgrade or free a slot._ This deployment uses `veyra` (`pczlchgagtyijadpbzqt`, `eu-west-2`, free, Postgres 17.12).
2. Apply the migrations in order — SQL Editor, the Management API path in §7, or the connector: `0001_init.sql`, then `0002_cascade_integrity.sql`, then `0003_storage_bucket.sql` (or create the bucket in the dashboard), then `0004_provider_keys.sql` (needed only for dashboard BYOK keys). All are idempotent.
3. Project Settings → API: copy the **Project URL** and the **service_role** key (or a `secret` API key). Setting `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` switches the store to Postgres — that is the whole switch, no code change.
   - On Vercel, attaching the Supabase integration does this for you: it injects `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PROJECT_REF`, `POSTGRES_*` and the auth keys. Redeploy afterwards; env changes do not reach a live deployment on their own.
   - **The anon key changes authentication, not just storage.** `NEXT_PUBLIC_SUPABASE_ANON_KEY` present ⇒ the app runs in Supabase Auth mode and local sign-in is refused (`localAuthAllowed()` returns false). Leave it unset to keep the `dev@veyra.local` demo identity; set it for real accounts. There is no both-at-once mode.
4. Authentication → URL Configuration: site URL `https://<your-host>`, redirect allow list including `{origin}/auth/callback`. Applied here via the Management API together with `mailer_autoconfirm=true`, so sign-up on this deployment needs no confirmation email — a **test posture**: the free tier sends only ~2 emails/hour and a missed email locks a tester out for an hour. Turn it off (and configure real SMTP) before treating the deployment as production. Sign-up is open either way, so autoconfirm does not widen who can register, only whether they must click a link.
5. Verify: `curl -s https://<host>/api/health | jq '.checks.database'` must read `backend=postgres supabase-configured`, and `host.ephemeralDatabase` must be `false`. A wrong project ref shows up here as a relation-not-found error rather than a silent fallback.
6. **Storage:** create the private bucket with `supabase/migrations/0003_storage_bucket.sql` (or Storage → New bucket → private, named `veyra-artefacts`). With the Supabase URL + service key already present, `storage.ts` switches object bytes from local disk to that bucket by default — no extra variable needed; an explicit `SUPABASE_STORAGE_BUCKET` overrides the name and `VEYRA_OBJECT_STORE=local` forces disk. Verify `/api/health` → `checks.storage.detail` reads `backend=supabase bucket=… probe=verified` and `host.ephemeralArtefacts` is `false`.

### 5.2 Vercel

```bash
npm i -g vercel
vercel link            # or: vercel --name veyra
vercel env add NEXT_PUBLIC_SUPABASE_URL production
vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY production
vercel env add SUPABASE_SERVICE_ROLE_KEY production
vercel env add SESSION_SECRET production            # openssl rand -hex 32
vercel env add VEYRA_AI_PROVIDERS production        # optional
vercel env add REDIS_URL production                 # optional (Upstash)
vercel deploy --prod
```

`vercel.json` sets `framework: nextjs`, `buildCommand: npm run build`, `installCommand: npm install`. No cron/edge config is required for the web tier.

To sign in on a deployment that has no Supabase Auth yet, also set `VEYRA_ALLOW_LOCAL_AUTH=1`, `SESSION_SECRET`, and optionally `LOCAL_USER_EMAIL` / `LOCAL_USER_PASSWORD` (defaults `dev@veyra.local` / `veyra-local-dev`). This is a **demo posture**: local mode is a single shared identity, so remove it as soon as Supabase Auth is wired.

**What the code does on a serverless host** (implemented in `src/lib/runtime.ts`, not advisory). When `VERCEL`/`VERCEL_ENV` is set — or `VEYRA_SERVERLESS=1` on any other platform:

- the writable directory defaults to `/tmp/veyra` (`VEYRA_WRITABLE_DIR` overrides, e.g. a mounted volume). `process.cwd()` is read-only there, so the `.data/` default would fail with `EROFS` on the first write;
- `browser.ts` refuses _before_ importing an engine, and `probeEngines()` reports all three engines unavailable with the reason — a scan therefore fails fast with a real message instead of importing a browser that can never start;
- `next.config.mjs` excludes `@sparticuz/chromium` (75 MB of compressed browser) and `puppeteer-core` from the function trace. Verified against the build output: only a 217-byte externals shim remains in the `.nft.json` files;
- `/api/health` and `/api/meta` return a `host` block (`platform`, `writableDir`, `ephemeralArtefacts`, `ephemeralDatabase`, `browserPossibleOnHost`) plus a `warnings` array, and the dashboard renders those warnings as alerts.

**What is and is not durable.** `/tmp` belongs to one instance and is wiped between invocations, so anything written to local disk there is ephemeral. This deployment avoids that for both kinds of state: **data** lives in Supabase Postgres and **object bytes** (captures, previews, exports) live in the private `veyra-artefacts` Storage bucket, so a Vercel-only deployment _is_ a system of record for projects, scans, findings and artefacts — `/api/health` reports `ephemeralDatabase:false` and `ephemeralArtefacts:false`. The one thing a serverless host cannot do is **run a browser**: scans queue in the `jobs` table but nothing drains them there. Capture needs a worker beside the web tier (§4, or the free GitHub-Actions worker in `ROADMAP.md` item 2). `VEYRA_WRITABLE_DIR=/tmp/veyra` is then only scratch space; with the bucket configured nothing important is written to it.

**Serverless constraint that shapes the architecture:** a Vercel function cannot run a 40-page browser scan inside its duration limit, and the filesystem is read-only outside `/tmp`. That is why:

- captures, comparisons, previews and exports run as **queued jobs**, and
- a **separate worker** (Fly.io, Render, ECS, a small VPS) runs `workers/browser-worker.ts` with a writable volume and enough memory for Chromium.

If you deploy the web tier to Vercel _without_ a worker, discovery still runs (it is plain HTTP) but every capture task fails immediately with the no-browser reason, and the scan finishes `failed` with that in `errorSummary` and `notes`. Nothing is queued forever and nothing pretends to have captured. The supported combinations are:

| Web                   | Worker                                                 | Verdict                                                                                       |
| --------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Vercel                | Free GitHub-Actions runner, or a Fly/ECS/VPS container | Recommended — data and object storage are both remote now; only the browser worker is missing |
| Self-hosted VM (Node) | same VM (`npm run worker`, or in-process)              | Recommended today: writable disk, real browser, one system of record                          |
| Vercel                | none                                                   | UI/API demo only: scans fail fast with the reason, data is ephemeral                          |

### 5.3 Worker deployment

See §4: the GitHub-Actions workflow for the free path, or a small VM with the systemd unit. For a container host, build your own image from this repository (Node 22, `npm ci`, Chromium runtime libraries) and run `npm run worker` — the worker expects no HTTP surface and no writable volume beyond scratch space when Postgres and the storage bucket are configured.

---

## 6. Environment reference

Full template with comments: [`.env.example`](.env.example). Grouped summary:

| Group       | Variables                                                                                                                                                                             | Required in production?                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Persistence | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`                                                                                                               | Yes for Postgres; otherwise the file store is used             |
| Auth        | `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SESSION_SECRET`                                                                                                                                     | Yes (Supabase) / `SESSION_SECRET` yes if local mode is enabled |
| Local mode  | `LOCAL_USER_EMAIL`, `LOCAL_USER_PASSWORD`, `VEYRA_ALLOW_LOCAL_AUTH`                                                                                                                   | Only if you deliberately run single-identity                   |
| Admin       | `VEYRA_ADMIN_EMAILS`, `VEYRA_MAINTENANCE_TOKEN`                                                                                                                                       | Recommended (retention endpoint)                               |
| AI          | `VEYRA_AI_PROVIDERS` or `OPENAI_COMPATIBLE_{BASE_URL,API_KEY,MODEL}`, `VEYRA_AI_MODEL_*`, `VEYRA_AI_TIMEOUT_MS`, `AI_BREAKER_*`, `AI_DAILY_TOKEN_BUDGET`, `AI_CACHE_*`                | No — product works without                                     |
| Queue       | `REDIS_URL`, `WORKER_CONCURRENCY`, `WORKER_POLL_MS`, `WORKER_BATCH_SIZE`, `MAINTENANCE_INTERVAL_MS`, `JOB_STALE_MS`, `WORKER_MAX_RUNTIME_MS`                                          | `REDIS_URL` recommended for multi-replica                      |
| Browser     | `BROWSER_TIMEOUT_MS`, `CHROMIUM_PATH`, `HEALTH_PROBE_BROWSER`, `VEYRA_ALLOW_LOCALHOST`                                                                                                | `VEYRA_ALLOW_LOCALHOST` must be **unset**                      |
| Limits      | `MAX_PAGES_PER_SCAN`, `MAX_CAPTURES_PER_SCAN`, `MAX_ACTIVE_SCANS_PER_USER`, `SCREENSHOT_TTL_HOURS`, `EXPORT_TTL_HOURS`, `MAX_REQUEST_BYTES`, `MAX_IMAGE_BYTES`, `MAX_IMAGE_DIMENSION` | Defaults are production-sane; each overrides the active plan   |
| Plan        | `VEYRA_PLAN` (`self-hosted` \| `managed` \| `team`)                                                                                                                                   | Default: auth mode decides (no Supabase → self-hosted)         |
| Storage     | `SUPABASE_STORAGE_BUCKET`, `VEYRA_OBJECT_STORE`, `VEYRA_STORAGE_DIR`, `VEYRA_DATA_FILE`                                                                                               | Durable only where the bucket is not configured                |
| Build       | `VEYRA_OUTPUT_STANDALONE`                                                                                                                                                             | `1` for self-contained bundles                                 |

> **`NEXT_PUBLIC_SUPABASE_URL` must be present at build time _and_ at runtime**, for two different reasons. It is inlined into the **client bundle** during `next build` (Next's `NEXT_PUBLIC_` rule), so a deployment that gains it only at runtime has a browser that does not know which host to call. It also drives **`connect-src`**, which is now built in two places: per request in `src/proxy.ts` for documents (runtime environment) and at build time in `next.config.mjs` for `/api/*` (frozen into `.next/routes-manifest.json`). Vercel's Supabase integration injects the variable into both environments; a hand-configured deployment must set both or sign-in breaks in one of the two ways. `npm run ui-audit` asserts the served header against `/api/auth/session`'s reported mode, so neither can pass unnoticed (SECURITY.md §9).

> **Every document route renders per request — this is a security control, not a preference.** `src/app/layout.tsx` sets `export const dynamic = 'force-dynamic'` because the CSP admits Next's inline flight-data scripts by **nonce** only, and a nonce can be stamped just onto a document rendered for that request. A prerendered route ships build-time HTML whose inline scripts carry no nonce, so the browser blocks them, React never bootstraps and the whole interface is inert — with a green build and HTTP 200. The cost is honest and recorded: **no CDN-cached HTML**, every page view is a render (marketing pages included, ~90 ms locally). Expect higher function-invocation counts on Vercel than a statically optimised Next app would show. Do not remove that line to "improve performance"; `tests/csp.test.ts` asserts it is present, and `npm run ui-audit` fails within seconds if the interface goes inert again.
> | Ops | `VEYRA_LOG_LEVEL`, `VEYRA_ALLOWED_DEV_ORIGINS` | dev only for the latter |

**`NEXT_PUBLIC_*` values are compiled into the client bundle.** Only the Supabase URL and anon key belong there; the service-role key must never be prefixed with `NEXT_PUBLIC_`.

---

## 7. Database migration

```bash
# A) Supabase Management API — no local Postgres client needed
export SUPABASE_ACCESS_TOKEN=<personal access token>
export SUPABASE_PROJECT_REF=<project ref>
npm run db:migrate
npm run db:migrate -- --status
npm run db:migrate -- --file 0002 --force     # re-apply one file

# B) Direct connection via psql
export DATABASE_URL=postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres
npm run db:migrate
```

`scripts/migrate.ts`:

- refuses to run without a target and prints the exact options,
- creates `public.schema_migrations` and records each applied file with its byte size,
- skips already-applied files unless `--force`,
- runs `psql` with `ON_ERROR_STOP=1` so a partial apply is a hard failure,
- prints the manual fallback command.

Both migrations are idempotent (`create … if not exists`, `drop policy/trigger/constraint if exists`, `create or replace function`), so re-running is safe. Apply `0001_init.sql` then `0002_cascade_integrity.sql`; `0003_storage_bucket.sql` creates the object bucket and `0004_provider_keys.sql` the BYOK key table (required only for the dashboard's bring-your-own-key feature).

**Verify after migrating:**

```sql
select count(*) from information_schema.tables where table_schema = 'public';  -- ≥ 21 incl. schema_migrations
select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and relrowsecurity = false;    -- must return 0 rows
select polname from pg_policy;                                                 -- one or more per table
```

---

## 8. Secrets handling

| Secret                      | Where it lives                                                  | Never                                                     |
| --------------------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server env (Vercel/Fly secrets)                                 | In a `NEXT_PUBLIC_` var, in the client bundle, in logs    |
| `SESSION_SECRET`            | Server env                                                      | Committed, reused across environments                     |
| AI provider keys            | Server env, referenced as `env:VAR` inside `VEYRA_AI_PROVIDERS` | Inlined in the provider JSON if that JSON is logged       |
| `VEYRA_MAINTENANCE_TOKEN`   | Server env                                                      | Used as a URL query parameter                             |
| `DATABASE_URL`              | Server env                                                      | Printed by migration output (the runner does not echo it) |

Controls already in place: `.gitignore` excludes `.env*`; the logger redacts fields matching `key|token|secret|password|cookie|authorization|credential|session` and values shaped like `sk-…`, `ghp_…`, `xox…`, `AIza…` or JWTs; `/settings` renders secrets as `set (redacted)`.

Rotation: `SESSION_SECRET` rotation invalidates local-mode sessions (users re-authenticate); Supabase key rotation is done in the dashboard followed by an env update and redeploy. Neither requires a schema change.

---

## 9. CI/CD

`.github/workflows/ci.yml` runs on push/PR to `main`:

| Job        | Steps                                                                                                                                                                                                                                  | Gate                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `quality`  | `npm ci` → prettier check (advisory) → `eslint .` → `tsc --noEmit` → `npm audit --audit-level=high`                                                                                                                                    | lint, types and audit block |
| `test`     | `npm test` (236 unit/integration tests) → `npm run build`                                                                                                                                                                              | blocks                      |
| `postgres` | live Postgres adapter suite (`tests/store-postgres.it.test.ts`) against the real project — **self-skips with a notice** unless the `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` secrets exist                              | blocks when secrets present |
| `storage`  | live object-store suite (`tests/storage-remote.it.test.ts`) against the real bucket — **self-skips** unless those two secrets plus `SUPABASE_STORAGE_BUCKET` exist                                                                     | blocks when secrets present |
| `browser`  | best-effort Chromium libs → build → start the app (local auth on) → wait for `/api/ready` → **assert Chromium is launchable** → `npm run smoke` end-to-end; failing sub-steps are re-emitted as check annotations, server log uploaded | blocks                      |

The `browser` job is the one that catches environment regressions: it exercises discovery, capture, section extraction, comparison, audit, redesign, preview render, assistant and export against a live server with a real fixture site. Steps that cannot run in CI are reported as `SKIP` with a reason, never as passes.

Deploy: `vercel deploy --prod` (or a Vercel Git integration on `main`). Worker deploys are a pull on the VM (or a `gh workflow run worker.yml` for the Actions path). Add an approval gate before production if the repository is shared.

---

## 10. Post-deploy verification

Run in order; each step has an expected result and a meaning when it fails.

```bash
BASE=https://your-app.example.com

# 1. Readiness — storage writable, database readable
curl -fsS $BASE/api/ready                       # {"ready":true}

# 2. Health — dependency checks, queue and AI state
curl -s $BASE/api/health | jq '.status, .checks, .queue.mode, .ai.configured'

# 3. Engine availability — the honest browser probe
curl -s "$BASE/api/meta?engines=1" | jq '.engines'
#    expect chromium.available == true; firefox/webkit false with a reason

# 4. Security headers
curl -sI $BASE | grep -Ei 'content-security-policy|strict-transport|x-content-type|cross-origin'

# 5. Unauthenticated access is refused
curl -s -o /dev/null -w '%{code}\n' $BASE/api/projects        # 401

# 6. Foreign ids do not leak existence
curl -s -o /dev/null -w '%{code}\n' $BASE/api/projects/00000000-0000-0000-0000-000000000000   # 404

# 7. End-to-end (with credentials for a staging identity)
npm run smoke -- --base $BASE --url https://example.com
#    expect PASS for scan/inspect/audit/redesign/export; SKIP lines name the reason

# 8. Confirm the SSRF escape hatch is off in production
curl -s $BASE/api/health | jq '.checks'      # and verify VEYRA_ALLOW_LOCALHOST is unset in the platform env
```

Then verify in the UI: sign in, `/settings` shows the expected store/auth/AI/queue modes, `/settings/usage` shows zero or plausible counters, and `/docs` renders the documents (a missing file renders "not written yet" rather than blank).

---

## 11. Rollback

**Application.** Redeploy the previous immutable build:

```bash
vercel rollback <deployment-url>       # or promote the prior deployment in the dashboard
fly image deploy ghcr.io/<org>/veyra-web:<previous-sha>
```

Web and worker images are tagged by commit SHA, so a rollback is a tag change, not a rebuild.

**Database.** Migrations are additive and idempotent, so a rolled-back application normally runs against a newer schema without issue (new columns are ignored). If a migration must be reversed, write `000N_revert_x.sql` as a forward migration — never edit an applied file, and never drop a column that a still-running older replica reads.

**Data.** Captures and exports are TTL-bounded, so a bad deploy mostly costs temporary artefacts. Saved assets and HTML snapshots are the durable data; take a Supabase backup/snapshot before destructive migrations.

**Secrets.** Rolling back does not rotate a secret that was exposed. Rotate it, then redeploy.

---

## 12. Operations runbook

| Task                     | Command                                                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apply migrations         | `npm run db:migrate`                                                                                                                                  |
| Check migration status   | `npm run db:migrate -- --status`                                                                                                                      |
| Seed a demo project      | `npm run db:seed -- --url https://example.com`                                                                                                        |
| Run the retention purge  | `curl -X POST -H "x-veyra-maintenance-token: $TOKEN" $BASE/api/admin/maintenance`                                                                     |
| Inspect queue depth      | `curl -s $BASE/api/health \| jq '.queue'`                                                                                                             |
| Inspect a job            | `curl -s -b jar.txt $BASE/api/jobs/{id}`                                                                                                              |
| Tail worker logs         | `journalctl -u veyra-worker -f`, `gh run watch` for the Actions worker (JSON lines)                                                                   |
| Restart a wedged browser | restart the worker replica; the browser is per-process                                                                                                |
| Re-run a failed capture  | Pages workspace → recapture, or `POST /api/projects/{id}/pages/{pageId}/recapture`                                                                    |
| Dead-lettered jobs       | query `jobs where status = 'dead'`, read `error`, fix the cause, then re-enqueue with the same idempotency key (it re-queues rather than duplicating) |

Scheduled work: the worker runs `purgeTemporaryAssets()` and the stale-`processing` reaper (`reapStaleJobs()`, `JOB_STALE_MS`, default 15 min) every `MAINTENANCE_INTERVAL_MS` (default 30 min). If you prefer an external scheduler, call `POST /api/admin/maintenance` from a cron with the maintenance token instead — it runs both now.

---

## 13. Current deployment status

Recorded because an undocumented gap reads as a claim:

| Item                   | Status                 | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository             | ✅ complete            | Web app, API, worker, scripts, migrations, tests, CI. No container images by decision — the worker runs as plain Node (§4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Automated tests        | ✅ 236 passing         | 19 files; `npm test` (two live integration suites — Postgres adapter, Supabase Storage — skip offline)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Type/lint gates        | ✅ clean               | `tsc --noEmit`, `eslint .`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Supabase project       | ✅ **attached**        | `veyra` (`pczlchgagtyijadpbzqt`, `eu-west-2`, free plan, Postgres 17.12, org `Founda`). `0001_init.sql` + `0002_cascade_integrity.sql` applied and verified by SQL: 20 tables, RLS on all 20, 22 policies, 47 indexes, 3 triggers, 5 foreign keys. Supabase Auth configured (site URL, redirect allow list, `mailer_autoconfirm=true` — test posture, see §5.1). Free-plan limits apply: 500 MB, 1 GB storage, 5 GB egress, and the project pauses after ~a week of inactivity.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Postgres verified live | ⚠️ **read path only**  | The deployment answers `backend=postgres supabase-configured` with `database.ok=true` (757 ms cold) from `/api/health`, which is a real `select` through PostgREST — so the client, schema, snake_case mapping and service-role access all work. The **write path is not yet proven end to end**: `tests/store-postgres.it.test.ts` covers it, but it needs the two repository secrets to run in CI (they cannot be written by the current token), and no authenticated POST has been made against the deployment yet.                                                                                                                                                                                                                                                                                                                                                                                        |
| Object storage         | ✅ **attached**        | Private Supabase Storage bucket `veyra-artefacts` (`0003_storage_bucket.sql`, 25 MB/object cap, **no storage policies** — the app uses the service role and every read is ownership-checked in the route). `storage.ts` selects it when `SUPABASE_STORAGE_BUCKET` is set; `/api/health` runs a write→read→verify→delete probe (`checks.storage.detail = backend=supabase bucket=veyra-artefacts probe=verified`) and `host.ephemeralArtefacts` is `false`. Verified live. Free-plan ceiling: 1 GB storage, 5 GB egress/month.                                                                                                                                                                                                                                                                                                                                                                                 |
| Vercel deployment      | ✅ **live (web tier)** | Project `veyra` (`prj_il4r6D4zA5JCAgEV9TZKZ6w8fltf`, team `brave290-s-projects`, hobby, `iad1`, Node 26, 300 s) from `main` — alias **https://veyra-theta-gray.vercel.app**. Env: `SESSION_SECRET`, `VEYRA_WRITABLE_DIR=/tmp/veyra`, `VEYRA_LOG_LEVEL`, `NEXT_PUBLIC_SITE_URL`, `SUPABASE_STORAGE_BUCKET=veyra-artefacts`, plus the Supabase integration's `NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`/`POSTGRES_*`. **Durable now:** data in Postgres, artefacts in the bucket — `/api/health` reports `backend=postgres`, `ephemeralDatabase:false`, `ephemeralArtefacts:false`. The local-auth vars (`VEYRA_ALLOW_LOCAL_AUTH`, `LOCAL_USER_*`) are now **inert**: Supabase Auth is configured, so production sign-in is Supabase and `dev@veyra.local` is refused. The one honest gap left: **no browser runs on a serverless host**, so captures need a worker beside it.                      |
| Worker deployment      | ❌ not deployed        | The free path is wired: `.github/workflows/worker.yml` drains the queue on a GitHub-hosted runner with `WORKER_MAX_RUNTIME_MS` bounded runs — but it has **not been executed against the live database yet** (it needs the `SESSION_SECRET` secret added, then `gh workflow run worker.yml`). No always-on worker is running.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| AI provider            | ❌ not configured      | No API key in this environment. Deterministic analysis and the local parser are the active paths, and the UI says so.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Firefox / WebKit       | ❌ unavailable         | Playwright browser downloads fail in the sandbox; reported honestly by `probeEngines()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Chromium capture       | ⚠️ **verified in CI**  | The `@sparticuz/chromium` binary dies with SIGBUS **in this dev sandbox** and cannot run on Vercel at all. But the CI `browser` job launches it on a free GitHub-hosted runner and drives the full chain green — scan → capture → sections → profile → audit → recommendations → exports → download — which is also what caught the `page.evaluate` extraction bug (scripts passed as bare `() => {}` strings returned `undefined`). Production needs a hosted worker (a free Actions runner, or a container) to drain capture jobs.                                                                                                                                                                                                                                                                                                                                                                          |
| CI                     | ✅ **green**           | All six jobs run on GitHub-hosted runners for this public repo: `quality` (prettier/tsc/eslint/build), `test` (227 unit/integration), `postgres` + `storage` (live adapter suites — self-skip until the three repository secrets are added; the token here cannot write them), `browser` (real-Chromium e2e: the API smoke test **and** `npm run ui-audit`, which drives the actual interface and measures layout shift, the hamburger, the theme toggle and the sign-in form; the `workflow_dispatch` input `ui_audit_url` runs the same audit against a live deployment, including a real sign-in when the optional `UI_AUDIT_EMAIL`/`UI_AUDIT_PASSWORD` secrets exist) and a separate `worker.yml` workflow (GitHub-Actions capture worker, dispatch-only until the secrets are added). The workflow had never parsed before PR #4 — a template literal containing `}:` broke the YAML — and is green now. |

The next concrete steps are, in order: attach a Supabase project (or point `DATABASE_URL` at any Postgres) and migrate; deploy a worker container; deploy the web tier; run `npm run smoke -- --base <url>`; then add an AI provider and re-run the smoke test to confirm the model path.
