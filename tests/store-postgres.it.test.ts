/**
 * Live Postgres (Supabase) integration test.
 *
 * Skipped unless `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are
 * present, so `npm test` stays offline and deterministic. CI runs it in the
 * `postgres` job against the real project (`.github/workflows/ci.yml`) — that is
 * the only place the Postgres adapter can be proven, because the schema, the
 * snake_case mapping, the jsonb columns, the numeric/timestamptz casts and the
 * unique constraints are all things a file store cannot exercise.
 *
 * Every row written here belongs to a run-scoped owner UUID, and `afterAll`
 * deletes by that owner, so a failed run leaves no residue in the database.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import type { CaptureTask, DiscoveredPage, JobRecord, Screenshot } from '@/lib/types';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const live = Boolean(supabaseUrl && serviceKey);
const describeLive = live ? describe : describe.skip;

// A valid UUID that cannot collide with a real user or another run.
const OWNER = `00000000-0000-4000-8000-${crypto.randomBytes(6).toString('hex')}`;
const OTHER = `00000000-0000-4000-8000-${crypto.randomBytes(6).toString('hex')}`;

/** Tables with an `owner_id` column; everything else cascades from `projects`. */
const OWNER_TABLES = ['jobs', 'usage_events', 'ai_conversations', 'exports', 'saved_assets', 'audit_logs', 'scans', 'projects'];

async function client() {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(supabaseUrl!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function store() {
  const { getStore, uid, nowIso } = await import('@/lib/store');
  return { s: getStore(), uid, nowIso };
}

describeLive('Postgres adapter (live Supabase)', () => {
  let projectId = '';

  beforeAll(async () => {
    const { resetStore } = await import('@/lib/store');
    resetStore();
  });

  afterAll(async () => {
    // Owner-scoped cleanup. `ai_messages` cascades from `ai_conversations` and
    // `audit_logs` keys on actor_id, so both are cleared explicitly.
    const c = await client();
    for (const table of OWNER_TABLES) {
      const column = table === 'audit_logs' ? 'actor_id' : 'owner_id';
      await c.from(table).delete().eq(column, OWNER);
      await c.from(table).delete().eq(column, OTHER);
    }
  });

  it('selects the postgres backend and reports it', async () => {
    const { s } = await store();
    expect(s.backend).toBe('postgres');
  });

  it('round-trips a project and scopes reads by owner', async () => {
    const { s, uid, nowIso } = await store();
    const mine = await s.createProject({
      id: uid(),
      ownerId: OWNER,
      name: 'Live PG project',
      description: 'd',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    projectId = mine.id;
    const theirs = await s.createProject({
      id: uid(),
      ownerId: OTHER,
      name: 'Other owner',
      description: '',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });

    const listed = await s.listProjects(OWNER);
    expect(listed.map((p) => p.id)).toContain(mine.id);
    expect(listed.map((p) => p.id)).not.toContain(theirs.id);
    // The adapter filters by owner_id server-side; another owner's row is not
    // merely hidden in the response, it is not returned at all.
    expect(await s.getProject(theirs.id, OWNER)).toBeNull();
    expect((await s.getProject(mine.id, OWNER))?.name).toBe('Live PG project');
  });

  it('persists jsonb columns as structured data (config, progress, notes)', async () => {
    const { s, uid, nowIso } = await store();
    const { DEFAULT_SCAN_CONFIG } = await import('@/lib/devices');
    const scan = await s.createScan({
      id: uid(),
      projectId,
      ownerId: OWNER,
      sourceUrl: 'https://example.com/',
      normalizedDomain: 'example.com',
      status: 'capturing',
      config: { ...DEFAULT_SCAN_CONFIG, maxPages: 7, excludePatterns: ['^/tag/'] },
      progress: { discovered: 4, queued: 3, captured: 1, failed: 1, skipped: 0, blocked: 0, total: 4 },
      notes: ['partial capture: 1 of 4 tasks failed'],
      limitReached: true,
      startedAt: nowIso(),
      completedAt: null,
      errorSummary: null,
      createdAt: nowIso(),
    });

    const read = await s.getScan(scan.id, OWNER);
    expect(read?.config.maxPages).toBe(7);
    expect(read?.config.excludePatterns).toEqual(['^/tag/']);
    expect(read?.config.devices.length).toBeGreaterThan(0);
    expect(read?.progress.captured).toBe(1);
    expect(read?.notes).toEqual(['partial capture: 1 of 4 tasks failed']);
    expect(read?.limitReached).toBe(true);
    // `scans.config` maps to the `configuration` column (a reserved word in the
    // schema); a broken rename would surface here as a missing field.
    expect(read?.status).toBe('capturing');
  });

  it('round-trips pages, tasks and screenshots including numeric and timestamptz casts', async () => {
    const { s, uid, nowIso } = await store();
    const scans = await s.listScans(projectId, OWNER);
    const scanId = scans[0].id;

    const page: DiscoveredPage = {
      id: uid(),
      scanId,
      url: 'https://example.com/',
      normalizedUrl: 'https://example.com/',
      depth: 0,
      discoverySource: 'seed',
      status: 'captured',
      errorCode: null,
      title: 'Example',
      httpStatus: 200,
      finalUrl: 'https://example.com/',
    };
    await s.addPage(page);

    const task: CaptureTask = {
      id: uid(),
      scanId,
      pageId: page.id,
      browserEngine: 'chromium',
      viewportWidth: 1440,
      viewportHeight: 900,
      deviceScaleFactor: 1.25, // numeric(4,2)
      devicePreset: 'desktop-1440',
      captureType: 'full-page',
      status: 'captured',
      attempts: 1,
      createdAt: nowIso(),
      completedAt: nowIso(),
      error: null,
    };
    await s.addTask(task);

    const shot: Screenshot = {
      id: uid(),
      scanId,
      pageId: page.id,
      captureTaskId: task.id,
      storageKey: `screenshots/${scanId}/${task.id}.png`,
      thumbKey: null,
      width: 1440,
      height: 2200,
      format: 'png',
      checksum: crypto.createHash('sha256').update('x').digest('hex'),
      temporary: true,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(), // timestamptz
      createdAt: nowIso(),
      saved: false,
      name: null,
      url: 'https://example.com/',
      pageUrl: 'https://example.com/',
      devicePreset: 'desktop-1440',
      browserEngine: 'chromium',
      captureType: 'full-page',
      viewportWidth: 1440,
      viewportHeight: 900,
      deviceScaleFactor: 1.25,
      title: 'Example',
      partial: false,
      kind: 'capture',
      parentScreenshotId: null,
      metadata: { bytes: 12345, engine: 'chromium', nested: { a: [1, 2] } },
    };
    await s.addScreenshot(shot);

    const readTask = (await s.listTasks(scanId)).find((t) => t.id === task.id);
    expect(Number(readTask?.deviceScaleFactor)).toBe(1.25);

    const readShot = await s.getScreenshot(shot.id);
    expect(readShot?.metadata).toMatchObject({ bytes: 12345, nested: { a: [1, 2] } });
    expect(readShot?.temporary).toBe(true);
    // Postgres returns timestamptz in its own format ("…+00:00"); it must still
    // parse as a date roughly an hour out, not as an Invalid Date.
    const expiry = new Date(readShot!.expiresAt as string).getTime();
    expect(Number.isFinite(expiry)).toBe(true);
    expect(expiry - Date.now()).toBeGreaterThan(30 * 60_000);

    const pages = await s.listPages(scanId);
    expect(pages.map((p) => p.id)).toContain(page.id);
  });

  it('enforces the idempotency_key unique constraint at the database level', async () => {
    const { s, uid, nowIso } = await store();
    const key = `it-${crypto.randomUUID()}`;
    const job: JobRecord = {
      id: uid(),
      type: 'page-capture',
      ownerId: OWNER,
      projectId,
      scanId: null,
      priority: 3,
      attempts: 0,
      maxAttempts: 3,
      status: 'queued',
      idempotencyKey: key,
      payload: { taskId: uid() },
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    };
    await s.addJob(job);
    expect((await s.findJobByIdempotencyKey(key))?.id).toBe(job.id);

    // A second job with the same key must be rejected by Postgres, not silently
    // accepted: enqueueJob() relies on the constraint existing.
    await expect(s.addJob({ ...job, id: uid() })).rejects.toThrow(/jobs insert failed/i);
  });

  it('orders the queue by priority and lets a claim be written back', async () => {
    const { s, uid, nowIso } = await store();
    const low: JobRecord = {
      id: uid(),
      type: 'image-processing',
      ownerId: OWNER,
      projectId,
      scanId: null,
      priority: 9,
      attempts: 0,
      maxAttempts: 3,
      status: 'queued',
      idempotencyKey: `it-${uid()}`,
      payload: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    };
    const high: JobRecord = { ...low, id: uid(), priority: 1, idempotencyKey: `it-${uid()}` };
    await s.addJob(low);
    await s.addJob(high);

    const queued = await s.listQueuedJobs(50);
    const mine = queued.filter((j) => j.ownerId === OWNER);
    expect(mine[0].id).toBe(high.id);

    // The worker's claim path: status → processing, attempts++, then completion.
    await s.updateJob({ ...high, status: 'processing', attempts: 1, updatedAt: nowIso() });
    expect((await s.getJob(high.id))?.status).toBe('processing');
    await s.updateJob({ ...high, status: 'completed', attempts: 1, error: null, updatedAt: nowIso() });
    const done = await s.getJob(high.id);
    expect(done?.status).toBe('completed');
    // The `jobs_updated_at` trigger sets updated_at from the database clock, so
    // it must be a real timestamp rather than whatever the client sent.
    expect(Number.isFinite(new Date(done!.updatedAt).getTime())).toBe(true);
  });

  it('sums usage units per owner since a timestamp and finds stale processing jobs', async () => {
    const { s, uid, nowIso } = await store();
    const yesterday = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString();
    await s.addUsage({
      id: uid(),
      ownerId: OWNER,
      projectId: null,
      operation: 'text',
      provider: 'it',
      model: 'test-model',
      units: 400,
      estimatedCost: 0,
      createdAt: nowIso(),
    });
    await s.addUsage({
      id: uid(),
      ownerId: OWNER,
      projectId: null,
      operation: 'text',
      provider: 'it',
      model: 'test-model',
      units: 250,
      estimatedCost: 0,
      createdAt: yesterday,
    });
    await s.addUsage({
      id: uid(),
      ownerId: OTHER,
      projectId: null,
      operation: 'text',
      provider: 'it',
      model: 'test-model',
      units: 999,
      estimatedCost: 0,
      createdAt: nowIso(),
    });

    expect(await s.sumUsageUnits(OWNER, new Date(Date.now() - 60_000).toISOString())).toBe(400);
    expect(await s.sumUsageUnits(OWNER, yesterday)).toBe(650);
    expect(await s.sumUsageUnits(OTHER, new Date(Date.now() - 60_000).toISOString())).toBe(999);

    // Stale query: a fresh claim is inside the window only when the cutoff is
    // in the future. (The jobs_updated_at trigger owns updated_at on Postgres,
    // so a genuinely old row cannot be synthesised here.)
    const job: JobRecord = {
      id: uid(),
      type: 'image-processing',
      ownerId: OWNER,
      projectId,
      scanId: null,
      priority: 5,
      attempts: 1,
      maxAttempts: 3,
      status: 'processing',
      idempotencyKey: `it-${uid()}`,
      payload: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    };
    await s.addJob(job);
    expect(await s.listStaleProcessingJobs(new Date(Date.now() - 60 * 60 * 1000).toISOString(), 50)).toEqual([]);
    const stale = await s.listStaleProcessingJobs(new Date(Date.now() + 60 * 60 * 1000).toISOString(), 50);
    expect(stale.some((j) => j.id === job.id)).toBe(true);
    await s.updateJob({ ...job, status: 'completed', error: null, updatedAt: nowIso() });
  });

  it('cascades a project delete through scans, pages, tasks and screenshots', async () => {
    const { s } = await store();
    const scans = await s.listScans(projectId, OWNER);
    const scanId = scans[0].id;
    expect((await s.listScreenshots(scanId)).length).toBeGreaterThan(0);

    await s.deleteProject(projectId, OWNER);

    expect(await s.getProject(projectId, OWNER)).toBeNull();
    expect(await s.listScans(projectId, OWNER)).toEqual([]);
    expect(await s.listPages(scanId)).toEqual([]);
    expect(await s.listScreenshots(scanId)).toEqual([]);
  });

  it('refuses to delete a project it does not own', async () => {
    const { s, uid, nowIso } = await store();
    const theirs = await s.createProject({
      id: uid(),
      ownerId: OTHER,
      name: 'Keep me',
      description: '',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await s.deleteProject(theirs.id, OWNER);
    expect(await s.getProject(theirs.id, OTHER)).not.toBeNull();
  });
});
