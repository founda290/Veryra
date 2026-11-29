# Contributing

Veyra is a measurement tool. The contribution standard follows from that: **a change must not make the product claim something it cannot prove.**

- [1. Ground rules](#1-ground-rules)
- [2. Development setup](#2-development-setup)
- [3. Where things live](#3-where-things-live)
- [4. Conventions](#4-conventions)
- [5. Adding a feature](#5-adding-a-feature)
- [6. Adding an API route](#6-adding-an-api-route)
- [7. Adding a design operation](#7-adding-a-design-operation)
- [8. Adding a store method](#8-adding-a-store-method)
- [9. Adding a skill](#9-adding-a-skill)
- [10. Testing requirements](#10-testing-requirements)
- [11. Pull request checklist](#11-pull-request-checklist)
- [12. Review criteria](#12-review-criteria)
- [13. Things that will be rejected](#13-things-that-will-be-rejected)
- [14. Commit and branch conventions](#14-commit-and-branch-conventions)
- [15. Getting help](#15-getting-help)

---

## 1. Ground rules

1. **No simulated functionality.** If a capability cannot run in an environment, it reports that. A stub that returns plausible-looking data is a defect, not a placeholder.
2. **Documented limitations stay documented.** If you change a ceiling, a failure mode or an availability claim, update the relevant document in the same PR.
3. **Measurements must be measured.** A finding needs a captured value behind it, or it is labelled `estimated`.
4. **Never widen the trust boundary** without a security note: SSRF policy, operation schema, CSP, RLS, ownership checks and log redaction are load-bearing.
5. **Fail loudly.** An error that is caught and swallowed becomes a wrong answer somewhere else. Record it, surface it, or explain in a comment why it is safe to ignore.
6. **Both backends.** A `Store` change lands in `postgresStore()` _and_ `fileStore()`, with a test.

---

## 2. Development setup

```bash
git clone https://github.com/founda290/Veryra.git veyra && cd veyra
npm ci
cp .env.example .env.local
npm run typecheck && npm run lint && npm test     # all green before you change anything
npm run dev                                       # http://localhost:3000
```

Useful local settings:

```bash
# .env.local
VEYRA_ALLOW_LOCALHOST=1      # lets you scan a local fixture site — development only
SESSION_SECRET=$(openssl rand -hex 32)
VEYRA_LOG_LEVEL=info
# VEYRA_AI_PROVIDERS=…       # optional; the product works without it
```

To exercise the browser pipeline end to end:

```bash
npm run dev          # terminal 1
npm run smoke        # terminal 2 — serves its own fixture site and drives the whole flow
```

If Chromium cannot launch, the smoke test says so and skips capture steps with a reason; BROWSER-ENGINE.md §9 lists the libraries a bare Linux host needs. **Do not stub NSS/NSPR libraries to force a launch** — the browser starts but has no working TLS, so every HTTPS capture fails and you will debug the wrong thing.

Database work:

```bash
export DATABASE_URL=postgresql://…       # or SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF
npm run db:migrate -- --status
npm run db:migrate
npm run db:seed -- --url https://example.com
```

---

## 3. Where things live

```
src/lib/          domain logic — no React, no Next.js imports (except api.ts helpers)
src/app/api/      route handlers: auth gate → validation → lib call → response
src/app/(app)/    authenticated workspace screens (server components fetch, clients interact)
src/app/(public)/ marketing, login, /docs
src/components/   ui.tsx (kit), icons.tsx, feature components
src/proxy.ts      session refresh + protected-route redirects
supabase/         migrations (idempotent SQL)
scripts/          migrate.ts, seed.ts, smoke.ts, lib/env.ts
workers/          browser-worker.ts
tests/            vitest suites
*.md              the 14 engineering documents (rendered in-app at /docs)
```

The dependency direction is one-way: `components → app/api → lib → (store|storage|browser|image|ai)`. `lib` never imports from `app` or `components`. The single deliberate cycle-break is `queue.ts` importing `scanner.ts` lazily inside `runJob`.

---

## 4. Conventions

**TypeScript.** `strict`. No `any` (the lint rule is `error`); the only accepted casts are `as unknown as Row` at the Postgres adapter boundary, and they stay inside `store.ts`. Prefer `type` imports (`consistent-type-imports` is on). Unused parameters are prefixed `_`.

**Modules.** Every `src/lib` file starts with a comment stating what it does and what it refuses to fake. Export functions, not classes, unless state is genuinely per-instance (`AiUnavailableError` is the exception).

**Client-safe modules.** Client components (`'use client'`) may import exactly three things from `src/lib`: `types.ts`, `devices.ts` and `supabase/client.ts`. Everything else touches Node built-ins or native packages — `image.ts` pulls in `sharp`, which drags `fs` and `child_process` into the browser bundle. `next dev` tolerates that; `next build` fails with `Module not found: Can't resolve 'fs'`. So shared vocabulary (types, enums, `SUPPORTED_FORMATS`, presets) lives in `types.ts`/`devices.ts` and the Node modules re-export it for server callers. `npm run build` is the gate that catches a leak — run it before opening a PR, not only in CI.

**Runtime paths.** Filesystem paths that come from the environment (`VEYRA_DATA_FILE`, `VEYRA_STORAGE_DIR`, the docs root) are marked `/* turbopackIgnore: true */` at the call site. Without it Turbopack traces the whole project into the server output — a deploy-size problem and a source-leak risk. The comment is not the security control: `storage.ts#resolveKey()` and the `ALLOWED` filename set in `docs.ts` are.

**Naming.** Domain vocabulary comes from `types.ts` and does not drift: a _scan_ discovers and captures; a _capture task_ is one page×device×engine×type; a _screenshot_ is a stored image with a `kind`; a _variation_ is an isolated redesign; an _operation_ is a validated style change; a _finding_ is a `Recommendation`.

**Errors.** Throw with a user-readable reason that names the missing thing ("No design profile for this page — capture it first"). `src/lib/api.ts` maps them: `not found` → 404, `not authorised` → 403, `AiUnavailableError` → 503 with `code`, everything else → 500 with the detail hidden in production.

**Logging.** `logger.info|warn|error(service, message, fields)`. Never log a secret, a cookie, a full page body or an API key — the redactor catches common shapes but is not a licence. Long strings are truncated at 500 chars by the logger.

**Styling.** Tokens, not literals. Component classes from `globals.css` before new utility soup. See DESIGN-SYSTEM.md §15.

**`next-env.d.ts`.** Next rewrites this file to point at whichever type directory it last generated: `next build` writes `.next/types/…`, `next dev` writes `.next/dev/types/…`. The committed version is the **build** one; do not commit the dev rewrite (`git checkout next-env.d.ts` after a dev session). `npm run typegen` regenerates route types without a full build, and CI runs it before `tsc --noEmit`.

**Formatting.** Prettier is advisory in CI (`format:check` continues on error) because a formatting-only failure should not block a correctness fix; run `npm run format` before pushing anyway.

---

## 5. Adding a feature

Work through this in order; each step has a artefact reviewers will look for.

1. **Where does it belong?** Pure logic → `src/lib/<domain>.ts`. Orchestration → `scanner.ts` (a new job type) or the relevant lib. UI → a component plus a server page that fetches.
2. **Types first.** Add the entity/union to `types.ts`. If it is persisted, add the table, indexes and RLS policy to a new migration, and the row mapping to `store.ts` (`TABLES` spec, including JSON columns).
3. **Both store backends.** Implement the method in `postgresStore()` and `fileStore()`; add it to the `Store` interface.
4. **The honest path.** Decide up front: what does this do when its input is missing, when a dependency is unavailable, and when it partially succeeds? Implement those branches.
5. **API surface.** A route handler that gates auth, validates, calls the lib and audits the action.
6. **UI.** Server page fetches and verifies ownership; client component renders states including empty/loading/error/partial.
7. **Tests.** Unit for the logic, an integration step in `tests/pipeline.test.ts` if it touches the store, and a smoke step if it is user-visible end to end.
8. **Docs.** Update the relevant document(s): `API.md` for routes, `DATABASE.md` for schema, `SCALING.md` for a new ceiling, `BROWSER-ENGINE.md`/`AI-ORCHESTRATION.md` for capability changes, `CHANGELOG.md` always, `ROADMAP.md` if it closes an item.

---

## 6. Adding an API route

```ts
import { getStore } from '@/lib/store';
import { audit, badRequest, json, notFound, readJson, requireUserOr401, serverError, guardRate } from '@/lib/api';

export const runtime = 'nodejs'; // required: sharp/puppeteer/pdfkit are native
export const dynamic = 'force-dynamic'; // ownership data is never static
// export const maxDuration = 60;       // only for routes that render or call a model

type Ctx = { params: Promise<{ projectId: string }> }; // Next 15+: params is a Promise

export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error; // 401

    const { projectId } = await ctx.params;
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project'); // 404, not 403

    const limited = guardRate(auth.user, 'my-action', 20, 60_000);
    if (limited) return limited; // 429 + Retry-After

    const parsed = await readJson<{ name?: string }>(request);
    if (!parsed.ok) return parsed.error; // 400 with a reason
    if (!parsed.body.name?.trim()) return badRequest('A name is required.');

    // … call lib, never reimplement domain logic in the handler …

    await audit(auth.user, 'thing.create', 'thing', id, { name: parsed.body.name });
    return json({ thing }, { status: 201 });
  } catch (e) {
    return serverError(e, 'create thing'); // maps known errors, logs the rest
  }
}
```

Non-negotiables: `nodejs` runtime, auth gate first, ownership resolved server-side, `404` for foreign resources, body read through `readJson` (size-limited), an audit row for mutations, and `serverError` so error mapping stays uniform. Add the route to the index in `API.md`.

---

## 7. Adding a design operation

The operation vocabulary is the security boundary between a model and the product. Widening it needs care.

1. Add the type to `OPERATION_TYPES` in `operations.ts`.
2. Add validation rules in `validateOperation` — every value must be range-checked or structurally checked. Colours go through `isValidColor`; free-text CSS through `isValidCssValue`.
3. Add CSS generation in `operationToCss`. Emit `!important` overrides scoped by `targetSelector`.
4. If it produces a token, extend `tokensFromOperations` in `redesign.ts`.
5. Add it to `CHANGE_SCHEMA` in `RedesignWorkspace.tsx` so the manual editor can produce it.
6. If the local parser should understand a phrasing for it, extend `parseInstructionLocally` **and** add a test that the emitted operation passes `validateOperation`.
7. Tests: positive case, negative case per rule, and the generated CSS asserted literally.
8. Docs: `API.md` §8 vocabulary list, `AI-ORCHESTRATION.md` §5, `SECURITY.md` §6.

Never add an operation that executes script, loads a remote stylesheet, writes a file, or accepts unvalidated CSS. If a request needs that, it is a different product.

---

## 8. Adding a store method

```ts
// 1. types.ts — the entity
export interface Widget { id: string; projectId: string; …; createdAt: string }

// 2. migration — table + indexes + RLS
create table if not exists public.widgets ( … );
create index if not exists widgets_project_idx on public.widgets (project_id, created_at desc);
alter table public.widgets enable row level security;
drop policy if exists widgets_owner_all on public.widgets;
create policy widgets_owner_all on public.widgets for all
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()))
  with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()));

// 3. store.ts — interface + both implementations + TABLES spec (json columns!)
widgets: { table: 'widgets', json: ['metadata'] },

// 4. fileStore cascade — deleteProject must remove the new rows
db.widgets = db.widgets.filter((w) => w.projectId !== id);

// 5. tests — ownership, persistence, cascade
```

The migration must be idempotent (`if not exists`, `drop policy if exists` before `create policy`) so `npm run db:migrate` is safe to re-run. The `with check` clause is required on write policies.

---

## 9. Adding a skill

Internal skills are authored in `src/lib/skills.ts` via the `skill()` helper and are MIT-licensed with this repository:

```ts
skill('rhythm', 'Rhythm', 'Keep vertical rhythm consistent across sections.',
  'Compare section padding against the measured spacing scale; propose one scale and apply it uniformly.',
  ['rhythm', 'spacing', 'vertical'], ['audit', 'redesign'],
  'Cannot detect intentional asymmetry; verify against the brand guidelines.'),
```

All fields are required, including `limitations` — a skill without a stated limitation is an overclaim. `tests/devices-skills.test.ts` enforces uniqueness, completeness and that any operation named in `supportedTasks` exists in the validator.

**External skills** go through `registerExternalSkill()`, which refuses without `inspected.repository` and `inspected.licenseVerified`. They are stored `trusted: false` and their guidance is never merged into system instructions. Complete the checklist in SECURITY.md §8 before registering one, and record the review in the PR.

---

## 10. Testing requirements

| Change                                              | Required tests                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------- |
| Pure logic (validation, colour, URL, CSS, markdown) | Unit tests with positive **and** negative cases                       |
| Security control                                    | A regression test that fails if the control is relaxed                |
| `Store` method                                      | File-backend test: ownership, persistence, cascade                    |
| Cross-module flow                                   | A step in `tests/pipeline.test.ts`                                    |
| New API route                                       | A step in `scripts/smoke.ts`, including its error path                |
| Browser behaviour                                   | A smoke assertion (unit tests must not mock the browser)              |
| UI-only change                                      | Type check + manual verification at 360/768/1440px; note it in the PR |

Conventions: real modules over mocks; temp directories via `VEYRA_DATA_FILE`/`VEYRA_STORAGE_DIR`; assert the error _reason_, not just that it threw; environment-dependent assertions degrade with a logged skip note rather than a false pass. See TESTING.md §11.

---

## 11. Pull request checklist

```markdown
## What

One paragraph: the behaviour change, not the file list.

## Why

The problem, with the measurement or user report behind it if there is one.

## Honesty impact

- [ ] No new claim the product cannot prove
- [ ] Failure/degradation paths implemented (missing input, unavailable dependency, partial success)
- [ ] Limits stated in the UI where a ceiling was added or changed
- [ ] Docs updated: API / DATABASE / SECURITY / SCALING / BROWSER-ENGINE / AI-ORCHESTRATION / DESIGN-SYSTEM
- [ ] CHANGELOG entry added
- [ ] ROADMAP updated if this closes an item

## Security impact

- [ ] No widening of the SSRF policy, operation schema, CSP, RLS or ownership checks
- [ ] New inputs validated at the boundary (type, range, length, allowlist)
- [ ] New mutations write an audit-log row
- [ ] No secrets in logs, errors or responses

## Verification

- [ ] npm run typecheck
- [ ] npm run lint
- [ ] npm test (paste the summary line)
- [ ] npm run smoke (paste PASS/FAIL/SKIP counts and every SKIP reason)
- [ ] Manual: which screens, at which widths
```

A PR without the smoke output (or an explanation of why it could not run) is not reviewable, because "it works on my machine" is exactly the claim the smoke test exists to replace.

---

## 12. Review criteria

Reviewers check, in order:

1. **Does it lie?** Any hardcoded result, fabricated measurement, swallowed error, placeholder that renders as data, or availability claim not backed by a probe.
2. **Does it fail well?** Missing input, unavailable dependency, concurrent edit, oversized payload, foreign resource — each has a branch and a message.
3. **Is it scoped?** Ownership resolved server-side, `404` for foreign ids, no client-trusted identity.
4. **Is it bounded?** New work has a ceiling; loops have limits; retries have a maximum; memory-heavy paths are queued rather than inline.
5. **Is it tested?** Negative cases exist. Security controls have regression tests.
6. **Is it documented?** The relevant `.md` changed in the same PR.
7. **Is it simple?** A smaller diff that covers the honest paths beats a larger one that covers more features.

---

## 13. Things that will be rejected

- Mock data presented as a result, "for now" placeholders that render like real output, or a `TODO` that returns success.
- A capability marked available without a runtime probe.
- Widening `VEYRA_ALLOW_LOCALHOST`, the operation vocabulary, the CSP or an RLS policy without a security note and a test.
- Logging secrets, cookies, full page bodies or provider responses.
- A `Store` method implemented in only one backend.
- Client-side trust of an owner id, project id or role.
- Silently retrying forever, or swallowing an error to keep a flow going.
- A finding without evidence, or an `estimated` value presented as measured.
- Large generated artefacts, captures or `.data/` contents committed to git.
- A dependency that could be replaced by ~50 lines in `src/lib` (the current tree has no UI kit, no icon package, no markdown library, no state library — that is deliberate).

---

## 14. Commit and branch conventions

Branches: `feat/<short-name>`, `fix/<short-name>`, `docs/<short-name>`, `chore/<short-name>`.

Commits: imperative, scoped, one logical change.

```
feat(redesign): restore-to-revision from the history panel
fix(ssrf): judge IPv4-embedded IPv6 by the address it carries
fix(store): give each cache its own arrays instead of sharing EMPTY
test(pipeline): assert export authorisation refusal
docs(api): document the recapture endpoint and its ceilings
```

A bug fix that a test caught should land the test and the fix together, and the commit body should say what the wrong behaviour was — TESTING.md §10 keeps a running list of exactly those.

---

## 15. Getting help

- Read the document for the area you are in first; they are written to answer "why is it like this" as well as "how do I use it".
- `/settings` on a running instance shows what is actually configured (store, auth, AI, queue, engines) — faster than guessing.
- `npm run smoke` output is the clearest description of what an environment can and cannot do.
- Open an issue for a defect with the smoke output or log lines attached. Security reports go through GitHub's private vulnerability reporting, not a public issue (SECURITY.md §16).
