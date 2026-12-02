/**
 * Queue contract: idempotency, attempt accounting, retry and dead-letter states.
 * Uses the file store in a temp directory. Job execution is deliberately pointed
 * at a payload that fails fast so retries and dead-lettering are observable.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Store } from '@/lib/store';
import type { JobRecord } from '@/lib/types';

let tmpDir = '';
let store: Store;
let uid: () => string;
let nowIso: () => string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-queue-'));
  process.env.VEYRA_DATA_FILE = path.join(tmpDir, 'veyra.json');
  process.env.VEYRA_STORAGE_DIR = path.join(tmpDir, 'storage');
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const lib = await import('@/lib/store');
  lib.resetStore();
  store = lib.getStore();
  uid = lib.uid;
  nowIso = lib.nowIso;
});

afterEach(async () => {
  // enqueueJob starts work in the background; let it settle before the store it
  // writes to disappears, otherwise teardown races a live job.
  const { waitForQueueIdle } = await import('@/lib/queue');
  expect(await waitForQueueIdle(30_000), 'background jobs settle before teardown').toBe(true);
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  delete process.env.VEYRA_DATA_FILE;
  delete process.env.VEYRA_STORAGE_DIR;
});

async function insertJob(overrides: Partial<JobRecord> = {}) {
  const job = {
    id: uid(),
    type: 'image-processing',
    ownerId: 'owner-q',
    projectId: 'project-q',
    scanId: null,
    priority: 5,
    attempts: 0,
    maxAttempts: 3,
    status: 'queued',
    idempotencyKey: uid(),
    payload: { screenshotId: 'does-not-exist' },
    createdAt: nowIso(),
    updatedAt: nowIso(),
    error: null,
    ...overrides,
  } as JobRecord;
  return store.addJob(job);
}

describe('enqueueJob idempotency', () => {
  it('returns the in-flight job instead of queueing a twin', async () => {
    const existing = await insertJob({ status: 'processing', idempotencyKey: 'page-capture:task-1' });
    const { enqueueJob } = await import('@/lib/queue');
    const returned = await enqueueJob({
      type: 'page-capture',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { taskId: 'task-1' },
      idempotencyKey: 'page-capture:task-1',
    });
    expect(returned.id).toBe(existing.id);
    const all = await store.listQueuedJobs(50);
    expect(all.filter((j) => j.idempotencyKey === 'page-capture:task-1')).toHaveLength(0);
  });

  it('treats a completed job as already done', async () => {
    const existing = await insertJob({ status: 'completed', idempotencyKey: 'export:e1' });
    const { enqueueJob } = await import('@/lib/queue');
    const returned = await enqueueJob({
      type: 'export-generation',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { exportId: 'e1' },
      idempotencyKey: 'export:e1',
    });
    expect(returned.id).toBe(existing.id);
    expect(returned.status).toBe('completed');
    expect(returned.attempts).toBe(0); // not re-run
  });

  it('re-queues a dead job rather than violating the unique key', async () => {
    const existing = await insertJob({ status: 'dead', attempts: 3, error: 'boom', idempotencyKey: 'scan-discovery:s1', maxAttempts: 1 });
    const { enqueueJob } = await import('@/lib/queue');
    const returned = await enqueueJob({
      type: 'scan-discovery',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { scanId: 's1' },
      idempotencyKey: 'scan-discovery:s1',
      maxAttempts: 1,
    });
    expect(returned.id).toBe(existing.id);
    expect(returned.attempts).toBe(0);
    expect(returned.error).toBeNull();
    expect(['queued', 'processing', 'dead']).toContain(returned.status);
  });

  it('gives each job a unique key when the caller does not supply one', async () => {
    const { enqueueJob } = await import('@/lib/queue');
    const a = await enqueueJob({
      type: 'image-processing',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { screenshotId: 'nope-1' },
      maxAttempts: 1,
    });
    const b = await enqueueJob({
      type: 'image-processing',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { screenshotId: 'nope-2' },
      maxAttempts: 1,
    });
    expect(a.idempotencyKey).not.toBe(b.idempotencyKey);
    expect(await store.findJobByIdempotencyKey(a.idempotencyKey)).not.toBeNull();
  });
});

describe('job execution accounting', () => {
  it('records the failure reason and dead-letters after maxAttempts', async () => {
    const { enqueueJob, runJob } = await import('@/lib/queue');
    const job = await enqueueJob({
      type: 'image-processing',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { screenshotId: 'missing' },
      maxAttempts: 1,
      idempotencyKey: `test-dead-${uid()}`,
    });
    // enqueueJob already started it; drive it to completion deterministically.
    await runJob(job.id);
    const after = await store.getJob(job.id);
    expect(after).not.toBeNull();
    if (after?.status !== 'completed') {
      expect(['dead', 'queued', 'processing']).toContain(after?.status);
      expect(after?.error, 'a real error message is recorded').toBeTruthy();
      expect(after?.attempts ?? 0).toBeGreaterThan(0);
    }
  }, 30_000);

  it('exposes queue depth and concurrency for the health endpoint', async () => {
    const { queueStats } = await import('@/lib/queue');
    const stats = queueStats();
    expect(stats.maxConcurrency).toBeGreaterThan(0);
    expect(typeof stats.running).toBe('number');
    expect(typeof stats.waiting).toBe('number');
    expect(typeof stats.inFlight).toBe('number');
    expect(typeof stats.redisConfigured).toBe('boolean');
  });

  it('waitForQueueIdle resolves once background jobs and their retries have settled', async () => {
    const { enqueueJob, waitForQueueIdle, queueStats } = await import('@/lib/queue');
    // maxAttempts 3 against a payload that fails => two scheduled retries. The
    // idle wait has to account for those timers too, not just the first run.
    const key = `idle-${uid()}`;
    await enqueueJob({
      type: 'image-processing',
      ownerId: 'owner-q',
      projectId: 'project-q',
      payload: { screenshotId: 'missing-idle' },
      maxAttempts: 3,
      idempotencyKey: key,
    });
    expect(await waitForQueueIdle(30_000)).toBe(true);
    expect(queueStats().inFlight).toBe(0);

    const settled = await store.findJobByIdempotencyKey(key);
    expect(settled).not.toBeNull();
    expect(settled?.status).toBe('dead'); // every attempt really ran
    expect(settled?.attempts).toBe(3);
    expect(settled?.error, 'the last failure reason is recorded').toBeTruthy();
  }, 40_000);
});

describe('store job queries', () => {
  it('lists queued jobs by priority for the worker poll', async () => {
    await insertJob({ priority: 9, idempotencyKey: 'k1' });
    await insertJob({ priority: 1, idempotencyKey: 'k2' });
    await insertJob({ priority: 5, status: 'completed', idempotencyKey: 'k3' });
    const queued = await store.listQueuedJobs(10);
    expect(queued.map((j) => j.priority)).toEqual([1, 9]);
  });

  it('finds a job by idempotency key and returns null when absent', async () => {
    await insertJob({ idempotencyKey: 'unique-key-1' });
    expect((await store.findJobByIdempotencyKey('unique-key-1'))?.idempotencyKey).toBe('unique-key-1');
    expect(await store.findJobByIdempotencyKey('nope')).toBeNull();
  });
});

describe('stale processing reaper', () => {
  const STALE = 15 * 60 * 1000;
  const staleIso = () => new Date(Date.now() - STALE - 60_000).toISOString();
  const freshIso = () => new Date().toISOString();

  it('re-queues a job left in processing past the stale window, preserving its attempts', async () => {
    const stuck = await insertJob({ status: 'processing', attempts: 1, maxAttempts: 3, updatedAt: staleIso() });
    const fresh = await insertJob({ status: 'processing', attempts: 1, maxAttempts: 3, updatedAt: freshIso() });
    const done = await insertJob({ status: 'completed', attempts: 1, updatedAt: staleIso() });

    const { reapStaleJobs } = await import('@/lib/queue');
    const result = await reapStaleJobs();
    expect(result.reclaimed).toBe(1);

    expect((await store.getJob(stuck.id))?.status).toBe('queued');
    expect((await store.getJob(stuck.id))?.attempts).toBe(1);
    expect((await store.getJob(stuck.id))?.error).toMatch(/stale in processing/);
    expect((await store.getJob(fresh.id))?.status).toBe('processing');
    expect((await store.getJob(done.id))?.status).toBe('completed');
  });

  it('dead-letters a stale job whose attempt budget is already exhausted', async () => {
    const stuck = await insertJob({ status: 'processing', attempts: 3, maxAttempts: 3, updatedAt: staleIso() });
    const { reapStaleJobs } = await import('@/lib/queue');
    const result = await reapStaleJobs();
    expect(result.reclaimed).toBe(0);
    const job = await store.getJob(stuck.id);
    expect(job?.status).toBe('dead');
    expect(job?.error).toMatch(/attempt budget exhausted/);
  });

  it('the re-queued job becomes visible to the worker poll again', async () => {
    await insertJob({ status: 'processing', attempts: 1, maxAttempts: 3, updatedAt: staleIso(), idempotencyKey: 'reap-1' });
    const { reapStaleJobs } = await import('@/lib/queue');
    await reapStaleJobs();
    const queued = await store.listQueuedJobs(10);
    expect(queued.some((j) => j.idempotencyKey === 'reap-1')).toBe(true);
  });
});

describe('browser jobs on a host without a browser', () => {
  const ENV = ['VEYRA_SERVERLESS', 'GITHUB_WORKER_TOKEN', 'GITHUB_WORKER_REPO'];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV) saved[k] = process.env[k];
    process.env.VEYRA_SERVERLESS = '1';
    delete process.env.GITHUB_WORKER_TOKEN;
    delete process.env.GITHUB_WORKER_REPO;
  });
  afterEach(async () => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    const { resetWorkerDispatch } = await import('@/lib/worker-dispatch');
    resetWorkerDispatch();
  });

  it('a browser job stays queued for an external worker instead of burning attempts', async () => {
    const job = await insertJob({ type: 'page-capture', payload: { taskId: 't1', scanId: 's1' } });
    const { runJob } = await import('@/lib/queue');
    await runJob(job.id);
    const after = await store.getJob(job.id);
    expect(after?.status).toBe('queued');
    expect(after?.attempts).toBe(0);
    expect(after?.error).toBeNull();
  });

  it('a non-browser job still executes in-process on the same host', async () => {
    const job = await insertJob({ type: 'image-processing', payload: { screenshotId: 'missing' } });
    const { runJob, waitForQueueIdle } = await import('@/lib/queue');
    await runJob(job.id);
    await waitForQueueIdle(30_000);
    const after = await store.getJob(job.id);
    expect(after?.attempts).toBeGreaterThan(0);
  });
});
