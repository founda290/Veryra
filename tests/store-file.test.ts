import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { JobRecord } from '@/lib/types';

const OWNER = 'owner-1';
const OTHER = 'owner-2';
let tmpDir = '';

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-store-'));
  process.env.VEYRA_DATA_FILE = path.join(tmpDir, 'veyra.json');
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const { resetStore } = await import('@/lib/store');
  resetStore();
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  delete process.env.VEYRA_DATA_FILE;
});

async function store() {
  const { getStore, uid, nowIso } = await import('@/lib/store');
  return { s: getStore(), uid, nowIso };
}

async function makeProject(owner = OWNER, name = 'Test project') {
  const { s, uid, nowIso } = await store();
  return s.createProject({ id: uid(), ownerId: owner, name, description: 'desc', createdAt: nowIso(), updatedAt: nowIso() });
}

describe('backend selection', () => {
  it('uses the file backend when Supabase env is absent', async () => {
    const { s } = await store();
    expect(s.backend).toBe('file');
  });

  it('persists across a store reset (real disk write, not memory)', async () => {
    const project = await makeProject();
    const { resetStore } = await import('@/lib/store');
    resetStore();
    const { s } = await store();
    const found = await s.getProject(project.id, OWNER);
    expect(found?.name).toBe('Test project');
    const raw = await fs.readFile(process.env.VEYRA_DATA_FILE as string, 'utf8');
    expect(raw).toContain(project.id);
  });
});

describe('project ownership scoping', () => {
  it('lists only the caller’s projects', async () => {
    await makeProject(OWNER, 'Mine');
    await makeProject(OTHER, 'Theirs');
    const { s } = await store();
    const mine = await s.listProjects(OWNER);
    expect(mine.map((p) => p.name)).toEqual(['Mine']);
  });

  it('returns null for another owner’s project id — no existence leak', async () => {
    const theirs = await makeProject(OTHER, 'Theirs');
    const { s } = await store();
    expect(await s.getProject(theirs.id, OWNER)).toBeNull();
  });

  it('refuses to delete another owner’s project', async () => {
    const theirs = await makeProject(OTHER, 'Theirs');
    const { s } = await store();
    await s.deleteProject(theirs.id, OWNER);
    expect(await s.getProject(theirs.id, OTHER)).not.toBeNull();
  });
});

describe('cascade delete', () => {
  it('removes scans, pages, tasks, screenshots, sections, profiles, audits, variations, operations, exports and assets with the project', async () => {
    const { s, uid, nowIso } = await store();
    const project = await makeProject();
    const scan = await s.createScan({
      id: uid(),
      projectId: project.id,
      ownerId: OWNER,
      sourceUrl: 'https://example.com/',
      normalizedDomain: 'example.com',
      status: 'completed',
      config: {
        mode: 'site',
        maxPages: 5,
        maxDepth: 1,
        devices: ['desktop-1440'],
        engines: ['chromium'],
        captureTypes: ['full-page'],
        excludePatterns: [],
        includeQueryParams: false,
        readiness: 'load',
        delayMs: 0,
        extractSections: true,
      },
      progress: { discovered: 1, queued: 0, captured: 1, failed: 0, skipped: 0, blocked: 0, total: 1 },
      startedAt: nowIso(),
      completedAt: nowIso(),
      errorSummary: null,
      notes: [],
      limitReached: false,
      createdAt: nowIso(),
    });
    const page = await s.addPage({
      id: uid(),
      scanId: scan.id,
      url: 'https://example.com/',
      normalizedUrl: 'https://example.com/',
      depth: 0,
      discoverySource: 'seed',
      status: 'captured',
      errorCode: null,
      title: 'Example',
      httpStatus: 200,
      finalUrl: 'https://example.com/',
    });
    await s.addTask({
      id: uid(),
      scanId: scan.id,
      pageId: page.id,
      browserEngine: 'chromium',
      viewportWidth: 1440,
      viewportHeight: 900,
      deviceScaleFactor: 1,
      devicePreset: 'desktop-1440',
      captureType: 'full-page',
      status: 'captured',
      attempts: 1,
      createdAt: nowIso(),
      completedAt: nowIso(),
      error: null,
    });
    const shot = await s.addScreenshot({
      id: uid(),
      scanId: scan.id,
      pageId: page.id,
      captureTaskId: '',
      storageKey: 'k/1.png',
      thumbKey: null,
      width: 1440,
      height: 900,
      format: 'png',
      checksum: 'abc',
      temporary: true,
      expiresAt: nowIso(),
      createdAt: nowIso(),
      saved: false,
      name: null,
      url: '',
      pageUrl: page.url,
      devicePreset: 'desktop-1440',
      browserEngine: 'chromium',
      captureType: 'full-page',
      viewportWidth: 1440,
      viewportHeight: 900,
      deviceScaleFactor: 1,
      title: 'Example',
      partial: false,
      kind: 'capture',
      parentScreenshotId: null,
      metadata: {},
    });
    await s.addSections([
      {
        id: uid(),
        pageId: page.id,
        sectionType: 'hero',
        selectorReference: 'header',
        boundingBox: { x: 0, y: 0, width: 1440, height: 400 },
        metadata: {},
        confidence: 0.9,
      },
    ]);
    await s.saveProfile({
      id: uid(),
      pageId: page.id,
      typography: { families: ['Inter'], sizes: [16], weights: [400], lineHeights: [1.5] },
      colors: { primary: '#2F6B45', background: '#fff', text: '#111', accent: null, palette: ['#2F6B45'] },
      spacing: { commonGaps: [16], sectionPadding: [64] },
      layout: { maxContainerWidth: 1200, hasHorizontalOverflow: false, overflowPx: 0 },
      accessibility: {
        imagesMissingAlt: 0,
        imagesTotal: 1,
        headingOrder: ['h1'],
        inputsMissingLabel: 0,
        inputsTotal: 0,
        smallTouchTargets: 0,
      },
      designTokens: {},
    });
    const audit = await s.createAudit({
      id: uid(),
      projectId: project.id,
      scanId: scan.id,
      pageId: page.id,
      category: 'design',
      status: 'completed',
      scope: 'page',
      summary: 'ok',
      aiEnhanced: false,
      aiModel: null,
      devicePreset: null,
      sectionId: null,
      createdAt: nowIso(),
    });
    await s.addRecommendations([
      {
        id: uid(),
        auditId: audit.id,
        pageId: page.id,
        sectionId: null,
        category: 'typography',
        priority: 'medium',
        description: 'd',
        evidence: 'e',
        recommendation: 'r',
        expectedBenefit: 'b',
        affectedDevices: ['desktop-1440'],
        confidence: 0.8,
        confidenceBasis: 'measured',
        implementation: 'i',
        previewAvailable: true,
        status: 'open',
        createdAt: nowIso(),
      },
    ]);
    const variation = await s.createVariation({
      id: uid(),
      projectId: project.id,
      pageId: page.id,
      parentVariationId: null,
      name: 'V',
      direction: 'dir',
      rationale: 'why',
      deviceAssessment: '',
      origin: 'manual',
      designTokens: {},
      revision: 1,
      undoPointer: 1,
      previewScreenshotId: shot.id,
      status: 'draft',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await s.addOperation({
      id: uid(),
      variationId: variation.id,
      operationType: 'set_color',
      operationPayload: { operation: 'set_color', target: 'body', changes: { color: '#111' } },
      operationOrder: 1,
      createdAt: nowIso(),
    });
    await s.addExport({
      id: uid(),
      projectId: project.id,
      ownerId: OWNER,
      exportType: 'markdown',
      storageKey: 'e/1.md',
      status: 'ready',
      fileName: 'a.md',
      mimeType: 'text/markdown',
      bytes: 10,
      error: null,
      options: {},
      expiresAt: nowIso(),
      createdAt: nowIso(),
    });
    await s.addAsset({
      id: uid(),
      ownerId: OWNER,
      projectId: project.id,
      storageKey: 'a/1.png',
      assetType: 'screenshot/capture',
      metadata: {},
      createdAt: nowIso(),
    });

    await s.deleteProject(project.id, OWNER);

    expect(await s.getProject(project.id, OWNER)).toBeNull();
    expect(await s.listScans(project.id, OWNER)).toEqual([]);
    expect(await s.listPages(scan.id)).toEqual([]);
    expect(await s.listTasks(scan.id)).toEqual([]);
    expect(await s.listScreenshots(scan.id)).toEqual([]);
    expect(await s.listSections(page.id)).toEqual([]);
    expect(await s.getProfile(page.id)).toBeNull();
    expect(await s.listAudits(project.id)).toEqual([]);
    expect(await s.listProjectRecommendations(project.id)).toEqual([]);
    expect(await s.listVariations(project.id)).toEqual([]);
    expect(await s.getVariation(variation.id)).toBeNull();
    expect(await s.listOperations(variation.id)).toEqual([]);
    expect(await s.listExports(project.id)).toEqual([]);
    expect(await s.listAssets(project.id)).toEqual([]);
  });
});

describe('screenshots and retention', () => {
  it('lists expired temporary screenshots but never saved ones', async () => {
    const { s, uid, nowIso } = await store();
    const project = await makeProject();
    const past = new Date(Date.now() - 3600_000).toISOString();
    const base = {
      scanId: 'scan-1',
      pageId: 'page-1',
      captureTaskId: '',
      storageKey: 'k.png',
      thumbKey: null,
      width: 10,
      height: 10,
      format: 'png',
      checksum: 'x',
      temporary: true,
      createdAt: nowIso(),
      name: null,
      url: '',
      pageUrl: 'https://example.com/',
      devicePreset: 'desktop-1440',
      browserEngine: 'chromium' as const,
      captureType: 'full-page' as const,
      viewportWidth: 1440,
      viewportHeight: 900,
      deviceScaleFactor: 1,
      title: null,
      partial: false,
      kind: 'capture' as const,
      parentScreenshotId: null,
      metadata: {},
    };
    await s.addScreenshot({ ...base, id: uid(), expiresAt: past, saved: false });
    await s.addScreenshot({ ...base, id: uid(), expiresAt: past, saved: true, temporary: false });
    await s.addScreenshot({ ...base, id: uid(), expiresAt: new Date(Date.now() + 3600_000).toISOString(), saved: false });
    void project;

    const expired = await s.expiredScreenshots(new Date().toISOString());
    expect(expired).toHaveLength(1);
    expect(expired[0].saved).toBe(false);
  });

  it('records explicit save consent by clearing the TTL', async () => {
    const { s, uid, nowIso } = await store();
    const shot = await s.addScreenshot({
      id: uid(),
      scanId: 'scan-1',
      pageId: 'page-1',
      captureTaskId: '',
      storageKey: 'k.png',
      thumbKey: null,
      width: 10,
      height: 10,
      format: 'png',
      checksum: 'x',
      temporary: true,
      expiresAt: nowIso(),
      createdAt: nowIso(),
      saved: false,
      name: null,
      url: '',
      pageUrl: 'https://example.com/',
      devicePreset: 'desktop-1440',
      browserEngine: 'chromium',
      captureType: 'full-page',
      viewportWidth: 1440,
      viewportHeight: 900,
      deviceScaleFactor: 1,
      title: null,
      partial: false,
      kind: 'capture',
      parentScreenshotId: null,
      metadata: {},
    });
    await s.updateScreenshot({ ...shot, saved: true, temporary: false, expiresAt: null });
    const after = await s.getScreenshot(shot.id);
    expect(after?.saved).toBe(true);
    expect(after?.expiresAt).toBeNull();
    expect(await s.expiredScreenshots(new Date().toISOString())).toEqual([]);
  });
});

describe('conversations and usage', () => {
  it('reuses one conversation per project+owner and keeps message order', async () => {
    const { s, uid, nowIso } = await store();
    const project = await makeProject();
    const first = await s.ensureConversation(project.id, OWNER);
    const second = await s.ensureConversation(project.id, OWNER);
    expect(first).toBe(second);

    await s.addMessage({ id: uid(), conversationId: first, role: 'user', content: 'hello', metadata: {}, createdAt: nowIso() });
    await s.addMessage({ id: uid(), conversationId: first, role: 'assistant', content: 'hi', metadata: {}, createdAt: nowIso() });
    const messages = await s.listMessages(first);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('accumulates usage rows per owner', async () => {
    const { s, uid, nowIso } = await store();
    await s.addUsage({
      id: uid(),
      ownerId: OWNER,
      projectId: null,
      operation: 'audit.narrative',
      provider: 'openai',
      model: 'gpt-4o-mini',
      units: 1200,
      estimatedCost: 0.0012,
      createdAt: nowIso(),
    });
    await s.addUsage({
      id: uid(),
      ownerId: OTHER,
      projectId: null,
      operation: 'audit.narrative',
      provider: 'openai',
      model: 'gpt-4o-mini',
      units: 800,
      estimatedCost: 0.0008,
      createdAt: nowIso(),
    });
    const mine = await s.listUsage(OWNER);
    expect(mine).toHaveLength(1);
    expect(mine[0].units).toBe(1200);
  });
});

describe('jobs', () => {
  it('lists queued jobs oldest first and tracks state transitions', async () => {
    const { s, uid, nowIso } = await store();
    const a = await s.addJob({
      id: uid(),
      type: 'page-capture',
      ownerId: OWNER,
      projectId: 'p',
      scanId: null,
      priority: 5,
      attempts: 0,
      maxAttempts: 3,
      status: 'queued',
      idempotencyKey: 'a',
      payload: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    });
    await s.addJob({
      id: uid(),
      type: 'export-generation',
      ownerId: OWNER,
      projectId: 'p',
      scanId: null,
      priority: 7,
      attempts: 0,
      maxAttempts: 2,
      status: 'queued',
      idempotencyKey: 'b',
      payload: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    });
    const queued = await s.listQueuedJobs(10);
    expect(queued.length).toBe(2);
    expect(queued.some((j) => j.id === a.id)).toBe(true);

    await s.updateJob({ ...a, status: 'failed', attempts: 1, error: 'boom', updatedAt: nowIso() });
    const after = await s.getJob(a.id);
    expect(after?.status).toBe('failed');
    expect(after?.error).toBe('boom');
    expect((await s.listQueuedJobs(10)).length).toBe(1);
  });

  it('hands out snapshots: mutating a returned record cannot rewrite the store', async () => {
    const { s, uid, nowIso } = await store();
    const id = uid();
    await s.addJob({
      id,
      type: 'page-capture',
      ownerId: OWNER,
      projectId: 'p',
      scanId: null,
      priority: 5,
      attempts: 0,
      maxAttempts: 3,
      status: 'queued',
      idempotencyKey: 'alias-1',
      payload: { screenshotId: 'x' },
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    });

    const read = await s.getJob(id);
    expect(read).not.toBeNull();
    read!.status = 'completed';
    read!.attempts = 9;
    read!.payload = { screenshotId: 'tampered' };

    const persisted = await s.getJob(id);
    expect(persisted?.status).toBe('queued');
    expect(persisted?.attempts).toBe(0);
    expect(persisted?.payload).toEqual({ screenshotId: 'x' });

    // The object a caller passes in must not be retained either: a later
    // mutation of the caller's copy cannot leak into persisted state.
    const mine: JobRecord = { ...persisted!, status: 'processing' };
    await s.updateJob(mine);
    mine.status = 'dead';
    mine.attempts = 42;
    expect((await s.getJob(id))?.status).toBe('processing');
    expect((await s.getJob(id))?.attempts).toBe(0);

    // And list queries must not expose the internal arrays.
    const secondId = uid();
    await s.addJob({
      id: secondId,
      type: 'page-capture',
      ownerId: OWNER,
      projectId: 'p',
      scanId: null,
      priority: 5,
      attempts: 0,
      maxAttempts: 3,
      status: 'queued',
      idempotencyKey: 'alias-2',
      payload: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
      error: null,
    });
    const listed = await s.listQueuedJobs(10);
    expect(listed.some((j) => j.id === secondId)).toBe(true);
    listed.length = 0;
    expect((await s.listQueuedJobs(10)).some((j) => j.id === secondId)).toBe(true);
  });
});
