import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Scan } from '@/lib/types';

const OWNER = 'owner-veyra';
let tmpDir = '';

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-veyraai-'));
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
  const { veyraAssistantReply, veyraLocalEnabled, setVeyraLocalEnabled } = await import('@/lib/veyra-ai');
  return { s: getStore(), uid, nowIso, veyraAssistantReply, veyraLocalEnabled, setVeyraLocalEnabled };
}

async function seedProject() {
  const { s, uid, nowIso } = await store();
  const project = await s.createProject({
    id: uid(),
    ownerId: OWNER,
    name: 'Veyra AI fixtures',
    description: 'desc',
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  return project;
}

async function seedScan(projectId: string, overrides: Partial<Scan> = {}) {
  const { s, uid, nowIso } = await store();
  const scan = await s.createScan({
    id: uid(),
    projectId,
    ownerId: OWNER,
    sourceUrl: 'https://example.com/',
    normalizedDomain: 'example.com',
    status: 'capturing',
    config: {
      mode: 'site',
      maxPages: 0,
      maxDepth: 6,
      devices: ['desktop-1440'],
      engines: ['chromium'],
      captureTypes: ['full-page'],
      excludePatterns: [],
      includeQueryParams: false,
      readiness: 'load',
      delayMs: 0,
      extractSections: true,
    },
    progress: { discovered: 12, queued: 4, captured: 6, failed: 1, skipped: 0, blocked: 1, total: 12 },
    startedAt: nowIso(),
    completedAt: null,
    errorSummary: null,
    notes: [],
    limitReached: false,
    createdAt: nowIso(),
    ...overrides,
  });
  await s.addPage({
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
  await s.addPage({
    id: uid(),
    scanId: scan.id,
    url: 'https://example.com/pricing',
    normalizedUrl: 'https://example.com/pricing',
    depth: 1,
    discoverySource: 'link',
    status: 'blocked',
    errorCode: 'forbidden',
    title: null,
    httpStatus: null,
    finalUrl: null,
  });
  return scan;
}

describe('user preferences (built-in engine toggle)', () => {
  it('defaults to enabled when no row exists', async () => {
    const { s, veyraLocalEnabled } = await store();
    expect(await veyraLocalEnabled(s, OWNER)).toBe(true);
  });

  it('round-trips a toggle off and on, scoped per owner', async () => {
    const { s, uid, nowIso, veyraLocalEnabled, setVeyraLocalEnabled } = await store();
    await setVeyraLocalEnabled(s, OWNER, false);
    expect(await s.getUserPreferences(OWNER)).toMatchObject({ ownerId: OWNER, veyraLocalEnabled: false });
    expect(await veyraLocalEnabled(s, OWNER)).toBe(false);
    expect(await veyraLocalEnabled(s, 'someone-else')).toBe(true);
    await setVeyraLocalEnabled(s, OWNER, true);
    const row = await s.getUserPreferences(OWNER);
    expect(row?.veyraLocalEnabled).toBe(true);
    expect(row?.updatedAt).toBeTruthy();
    expect(uid).toBeTruthy();
    expect(nowIso).toBeTruthy();
    void uid;
    void nowIso;
  });

  it('persists across a store reset (real disk write, not memory)', async () => {
    const { s, setVeyraLocalEnabled } = await store();
    await setVeyraLocalEnabled(s, OWNER, false);
    const { resetStore } = await import('@/lib/store');
    resetStore();
    const { s: s2, veyraLocalEnabled } = await store();
    expect(await veyraLocalEnabled(s2, OWNER)).toBe(false);
    void s;
  });
});

describe('veyraAssistantReply (built-in rules engine)', () => {
  it('answers a progress question using only real stored numbers', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    await seedScan(project.id);
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'what is the progress of my scan?');
    expect(reply).toContain('Veyra AI (built-in)');
    expect(reply).toContain('12');
    expect(reply).toContain('6 of 12');
    expect(reply).toContain('capturing');
  });

  it('answers a pages question with real URLs', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    await seedScan(project.id);
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'how many pages were found?');
    expect(reply).toContain('Veyra AI (built-in)');
    expect(reply).toContain('2 page');
    expect(reply).toContain('https://example.com/pricing');
    expect(reply).toContain('blocked');
  });

  it('answers a findings question from real recommendations only', async () => {
    const { s, uid, nowIso, veyraAssistantReply } = await store();
    const project = await seedProject();
    await s.createAudit({
      id: 'audit-fixture',
      projectId: project.id,
      scanId: 'scan-fixture',
      pageId: null,
      category: 'contrast',
      status: 'completed',
      scope: 'full-site',
      summary: null,
      aiEnhanced: false,
      aiModel: null,
      devicePreset: null,
      sectionId: null,
      createdAt: nowIso(),
    });
    await s.addRecommendations([
      {
        id: uid(),
        auditId: 'audit-fixture',
        pageId: 'page-fixture',
        sectionId: null,
        category: 'contrast',
        priority: 'high',
        description: 'Body text contrast is 2.9:1 against the background.',
        evidence: 'measured contrast ratio',
        recommendation: 'Darken the body text colour to at least 4.5:1.',
        expectedBenefit: 'Readability',
        affectedDevices: ['desktop-1440'],
        confidence: 0.9,
        confidenceBasis: 'measured',
        implementation: 'set_color',
        previewAvailable: true,
        status: 'open',
        createdAt: nowIso(),
      },
    ]);
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'any issues found?');
    expect(reply).toContain('Veyra AI (built-in)');
    expect(reply).toContain('open finding');
    expect(reply).toContain('contrast is 2.9:1');
  });

  it('says there are no findings instead of inventing any', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'what problems did you find?');
    expect(reply).toContain('No findings recorded yet');
  });

  it('refuses to invent an overall score', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    await seedScan(project.id);
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'what is my quality score?');
    expect(reply).toContain('never');
    expect(reply).toMatch(/never invent an overall score|no overall score|do not produce an overall score/i);
  });

  it('returns null for design instructions so the parser handles them', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    await seedScan(project.id);
    expect(await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'make the hero background forest green')).toBeNull();
    expect(await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'increase the spacing between cards')).toBeNull();
  });

  it('explains what it can do when asked', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'what can you do?');
    expect(reply).toContain('Veyra AI (built-in)');
    expect(reply).toContain('no API key');
  });

  it('answers nothing when the engine is toggled off', async () => {
    const { s, veyraAssistantReply, setVeyraLocalEnabled } = await store();
    const project = await seedProject();
    await seedScan(project.id);
    await setVeyraLocalEnabled(s, OWNER, false);
    expect(await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'what is the progress of my scan?')).toBeNull();
  });

  it('is honest when no scan exists yet', async () => {
    const { s, veyraAssistantReply } = await store();
    const project = await seedProject();
    const reply = await veyraAssistantReply(s, { ownerId: OWNER, projectId: project.id }, 'how is the scan going?');
    expect(reply).toContain('no scans');
  });
});

describe('assistant integration (veyra-local mode)', () => {
  it('routes a question to the built-in engine and reports the mode', async () => {
    const project = await seedProject();
    const { runAssistantTurn } = await import('@/lib/assistant');
    const res = await runAssistantTurn({ ownerId: OWNER, projectId: project.id }, 'what is the progress of my scan?');
    expect(res.engine.mode).toBe('veyra-local');
    expect(res.reply).toContain('Veyra AI (built-in)');
    expect(res.operationsApplied).toHaveLength(0);
  });
});
