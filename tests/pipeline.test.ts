/**
 * Integration test over the real pipeline, minus the browser.
 *
 * It builds a captured dataset in the store (project → scan → page → HTML
 * snapshot → sections → profile → screenshot objects written with sharp), then
 * exercises audit, redesign, comparison, export and retention exactly as the API
 * routes do. No mocks: the same modules the routes call.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import type { Store } from '@/lib/store';

const OWNER = 'owner-integration';
let tmpDir = '';

let store: Store;
let uid: () => string;
let nowIso: () => string;

let projectId = '';
let scanId = '';
let pageId = '';
let shotA = '';
let shotB = '';
let variationId = '';

async function png(width: number, height: number, colour: { r: number; g: number; b: number }) {
  return sharp({ create: { width, height, channels: 3, background: colour } })
    .png()
    .toBuffer();
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-pipeline-'));
  process.env.VEYRA_DATA_FILE = path.join(tmpDir, 'veyra.json');
  process.env.VEYRA_STORAGE_DIR = path.join(tmpDir, 'storage');
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  const lib = await import('@/lib/store');
  lib.resetStore();
  store = lib.getStore();
  uid = lib.uid;
  nowIso = lib.nowIso;

  const project = await store.createProject({
    id: uid(),
    ownerId: OWNER,
    name: 'Integration project',
    description: 'Built by tests/pipeline.test.ts',
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  projectId = project.id;

  const scan = await store.createScan({
    id: uid(),
    projectId,
    ownerId: OWNER,
    sourceUrl: 'https://example.com/',
    normalizedDomain: 'example.com',
    status: 'completed',
    config: {
      mode: 'single',
      maxPages: 1,
      maxDepth: 0,
      devices: ['desktop-1440', 'mobile-390'],
      engines: ['chromium'],
      captureTypes: ['full-page'],
      excludePatterns: [],
      includeQueryParams: false,
      readiness: 'load',
      delayMs: 0,
      extractSections: true,
    },
    progress: { discovered: 1, queued: 0, captured: 2, failed: 0, skipped: 0, blocked: 0, total: 2 },
    startedAt: nowIso(),
    completedAt: nowIso(),
    errorSummary: null,
    notes: [],
    limitReached: false,
    createdAt: nowIso(),
  });
  scanId = scan.id;

  const page = await store.addPage({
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
  });
  pageId = page.id;

  await store.saveHtmlSnapshot(
    pageId,
    '<!doctype html><html><head><title>Example</title></head><body><header><h1>Hero</h1></header><main><p>Body</p></main><footer>Footer</footer></body></html>',
  );

  await store.addSections([
    {
      id: uid(),
      pageId,
      sectionType: 'header',
      selectorReference: 'header',
      boundingBox: { x: 0, y: 0, width: 1440, height: 96 },
      metadata: {},
      confidence: 0.94,
    },
    {
      id: uid(),
      pageId,
      sectionType: 'hero',
      selectorReference: 'header + section',
      boundingBox: { x: 0, y: 96, width: 1440, height: 520 },
      metadata: {},
      confidence: 0.88,
    },
    {
      id: uid(),
      pageId,
      sectionType: 'footer',
      selectorReference: 'footer',
      boundingBox: { x: 0, y: 1400, width: 1440, height: 200 },
      metadata: {},
      confidence: 0.72,
    },
  ]);

  await store.saveProfile({
    id: uid(),
    pageId,
    typography: {
      families: ['Georgia', 'Helvetica'],
      sizes: [12, 14, 15, 17, 19, 22, 28, 34, 44],
      weights: [400, 700],
      lineHeights: [1.15],
    },
    colors: {
      primary: '#2F6B45',
      background: '#FFFFFF',
      text: '#CCCCCC',
      accent: null,
      palette: ['#CCCCCC', '#DDDDDD', '#EEEEEE', '#FFFFFF', '#2F6B45', '#111111', '#222222', '#333333', '#444444', '#555555', '#666666'],
    },
    spacing: { commonGaps: [7, 13, 17, 23, 29], sectionPadding: [10, 120] },
    layout: { maxContainerWidth: null, hasHorizontalOverflow: true, overflowPx: 64 },
    accessibility: {
      imagesMissingAlt: 4,
      imagesTotal: 6,
      headingOrder: ['h1', 'h3'],
      inputsMissingLabel: 2,
      inputsTotal: 3,
      smallTouchTargets: 5,
    },
    designTokens: { '--color-text': '#CCCCCC' },
  });

  const { putObject, screenshotKey, checksum } = await import('@/lib/storage');
  const bufA = await png(1440, 1600, { r: 255, g: 255, b: 255 });
  const bufB = await png(390, 1200, { r: 24, g: 28, b: 26 });
  const keyA = screenshotKey(scanId, 'task-a');
  const keyB = screenshotKey(scanId, 'task-b');
  await putObject(keyA, bufA);
  await putObject(keyB, bufB);

  const base = {
    scanId,
    pageId,
    captureTaskId: '',
    thumbKey: null,
    format: 'png',
    temporary: true,
    saved: false,
    createdAt: nowIso(),
    name: null,
    url: '',
    pageUrl: 'https://example.com/',
    browserEngine: 'chromium' as const,
    captureType: 'full-page' as const,
    title: 'Example',
    partial: false,
    kind: 'capture' as const,
    parentScreenshotId: null,
    metadata: {},
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };
  const a = await store.addScreenshot({
    ...base,
    id: uid(),
    storageKey: keyA,
    checksum: checksum(bufA),
    width: 1440,
    height: 1600,
    devicePreset: 'desktop-1440',
    viewportWidth: 1440,
    viewportHeight: 900,
    deviceScaleFactor: 1,
  });
  const b = await store.addScreenshot({
    ...base,
    id: uid(),
    storageKey: keyB,
    checksum: checksum(bufB),
    width: 390,
    height: 1200,
    devicePreset: 'mobile-390',
    viewportWidth: 390,
    viewportHeight: 844,
    deviceScaleFactor: 3,
  });
  shotA = a.id;
  shotB = b.id;
});

afterAll(async () => {
  // The pipeline enqueues real background jobs (previews, image processing);
  // wait for them before deleting the store and objects they are writing to.
  const { waitForQueueIdle } = await import('@/lib/queue');
  await waitForQueueIdle(60_000);
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  delete process.env.VEYRA_DATA_FILE;
  delete process.env.VEYRA_STORAGE_DIR;
});

describe('audit over a measured profile', () => {
  it('produces findings with evidence, priority and confidence basis', async () => {
    const { analysePage } = await import('@/lib/scanner');
    const result = await analysePage({ ownerId: OWNER, projectId, pageId, scanId, scope: 'page' });
    expect(result.findings).toBeGreaterThan(3);

    const audit = await store.getAudit(result.auditId);
    expect(audit?.status).toBe('completed');
    expect(audit?.aiEnhanced).toBe(false); // no provider configured in tests
    expect(audit?.summary).toBeTruthy();

    const recs = await store.listRecommendations(result.auditId);
    expect(recs.length).toBe(result.findings);
    const categories = new Set(recs.map((r) => r.category));
    expect(categories.has('accessibility')).toBe(true); // 4/6 images missing alt
    expect(categories.has('responsiveness') || categories.has('layout')).toBe(true); // 64px overflow
    expect(categories.has('colour')).toBe(true); // #CCCCCC on #FFFFFF
    for (const r of recs) {
      expect(['measured', 'estimated']).toContain(r.confidenceBasis);
      expect(r.evidence.length).toBeGreaterThan(0);
      expect(r.status).toBe('open');
      expect(r.pageId).toBe(pageId);
    }
    const contrast = recs.find((r) => /contrast/i.test(r.description));
    expect(contrast?.confidenceBasis).toBe('measured');
    expect(contrast?.description).toMatch(/1\.6|1\.7|1\.8|1\.9|2\.\d/); // #CCC on #FFF ≈ 1.6:1
  });

  it('fails honestly when there is no profile to measure', async () => {
    const { analysePage } = await import('@/lib/scanner');
    const orphanPage = await store.addPage({
      id: uid(),
      scanId,
      url: 'https://example.com/no-profile',
      normalizedUrl: 'https://example.com/no-profile',
      depth: 1,
      discoverySource: 'link',
      status: 'captured',
      errorCode: null,
      title: null,
      httpStatus: 200,
      finalUrl: null,
    });
    await expect(analysePage({ ownerId: OWNER, projectId, pageId: orphanPage.id, scanId, scope: 'page' })).rejects.toThrow(
      /no design profile/i,
    );
  });
});

describe('visual comparison', () => {
  it('measures a real pixel difference and stores three artefacts', async () => {
    const { compareScreenshots } = await import('@/lib/scanner');
    const { ids, diffPercentage } = await compareScreenshots(shotA, shotB);
    expect(diffPercentage).toBeGreaterThan(50); // white desktop vs near-black mobile
    expect(Object.keys(ids).sort()).toEqual(['heatmap', 'overlay', 'side-by-side']);

    for (const [kind, id] of Object.entries(ids)) {
      const shot = await store.getScreenshot(id);
      expect(shot, kind).not.toBeNull();
      expect(shot?.kind).toBe(kind);
      expect(shot?.parentScreenshotId).toBe(shotA);
      expect(shot?.temporary).toBe(true);
      const meta = shot?.metadata as { diffPercentage?: number; changedPixels?: number; identical?: boolean };
      expect(typeof meta.diffPercentage).toBe('number');
      expect(meta.identical).toBe(false);
      const { getObject } = await import('@/lib/storage');
      const buf = await getObject(shot!.storageKey);
      expect(buf?.length).toBeGreaterThan(100);
    }
  });

  it('refuses to compare screenshots that do not exist', async () => {
    const { compareScreenshots } = await import('@/lib/scanner');
    await expect(compareScreenshots(shotA, 'missing-id')).rejects.toThrow(/not found/i);
  });
});

describe('redesign lab', () => {
  it('requires an HTML snapshot before a variation can be created', async () => {
    const { createVariation } = await import('@/lib/redesign');
    const noSnapshot = await store.addPage({
      id: uid(),
      scanId,
      url: 'https://example.com/no-snapshot',
      normalizedUrl: 'https://example.com/no-snapshot',
      depth: 1,
      discoverySource: 'link',
      status: 'captured',
      errorCode: null,
      title: null,
      httpStatus: 200,
      finalUrl: null,
    });
    await expect(createVariation({ projectId, pageId: noSnapshot.id, name: 'No snapshot' })).rejects.toThrow(/no HTML snapshot/i);
  });

  it('applies validated operations, bumps revisions and derives design tokens', async () => {
    const { createVariation, applyOperation, variationCss } = await import('@/lib/redesign');
    const variation = await createVariation({
      projectId,
      pageId,
      name: 'Dark editorial',
      direction: 'Invert to a dark surface',
      rationale: 'From accepted findings',
    });
    variationId = variation.id;
    expect(variation.revision).toBe(0);
    expect(variation.status).toBe('draft');

    const first = await applyOperation(
      variation.id,
      { operation: 'set_background', target: 'body', changes: { backgroundColor: '#101310' }, reason: 'Dark surface' },
      { render: false, actor: OWNER },
    );
    expect(first.ok).toBe(true);
    expect(first.variation?.revision).toBe(1);
    expect(first.variation?.undoPointer).toBe(1);
    expect(first.variation?.designTokens['--color-background-body']).toBe('#101310');

    const second = await applyOperation(
      variation.id,
      { operation: 'set_typography', target: 'headings', changes: { fontFamily: 'Inter', fontSize: 40, lineHeight: 1.15 } },
      { render: false, actor: OWNER },
    );
    expect(second.ok).toBe(true);
    expect(second.variation?.designTokens['--font-family-headings']).toBe('Inter');

    const css = await variationCss(variation.id);
    expect(css).toContain('background-color: #101310 !important');
    expect(css).toContain('h1, h2, h3');
    expect(css).toContain('font-size: 40px !important');

    const ops = await store.listOperations(variation.id);
    expect(ops.map((o) => o.operationOrder)).toEqual([1, 2]);
  });

  it('rejects an invalid operation and leaves the variation untouched', async () => {
    const { applyOperation } = await import('@/lib/redesign');
    const before = await store.getVariation(variationId);
    const res = await applyOperation(
      variationId,
      { operation: 'set_color', target: 'body', changes: { color: 'not-a-colour' } },
      { render: false },
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/invalid colour/i);
    const after = await store.getVariation(variationId);
    expect(after?.revision).toBe(before?.revision);
    expect((await store.listOperations(variationId)).length).toBe(2);
  });

  it('refuses control operations through the style-operation path', async () => {
    const { applyOperation } = await import('@/lib/redesign');
    for (const op of ['undo_change', 'redo_change', 'create_variation', 'compare_variations']) {
      const res = await applyOperation(variationId, { operation: op, target: 'body', changes: {} }, { render: false });
      expect(res.ok, op).toBe(false);
      expect(res.error, op).toMatch(/dedicated endpoint/i);
    }
  });

  it('undoes, redoes and restores to an exact revision', async () => {
    const { undo, redo, restoreRevision, variationCss } = await import('@/lib/redesign');
    const undone = await undo(variationId);
    expect(undone?.undoPointer).toBe(1);
    expect(await variationCss(variationId)).not.toContain('font-size: 40px');

    const redone = await redo(variationId);
    expect(redone?.undoPointer).toBe(2);
    expect(await variationCss(variationId)).toContain('font-size: 40px');

    const restored = await restoreRevision(variationId, 0);
    expect(restored?.undoPointer).toBe(0);
    expect(await variationCss(variationId)).toBe('');

    await restoreRevision(variationId, 2);
    expect((await store.getVariation(variationId))?.undoPointer).toBe(2);
    expect(await undo(variationId)).toBeTruthy();
    expect(await redo(variationId)).toBeTruthy();
  });

  it('discards the redo branch when a new operation is applied after an undo', async () => {
    const { undo, applyOperation } = await import('@/lib/redesign');
    await undo(variationId); // pointer 1 of 2
    const applied = await applyOperation(
      variationId,
      { operation: 'set_spacing', target: 'hero', changes: { padding: 48 } },
      { render: false },
    );
    expect(applied.ok).toBe(true);
    const ops = await store.listOperations(variationId);
    expect(ops.length).toBe(2); // the undone typography op is gone
    expect(ops.map((o) => o.operationType)).toEqual(['set_background', 'set_spacing']);
  });

  it('derives rule-based directions that all pass the operation validator', async () => {
    const { deriveDirections } = await import('@/lib/redesign');
    const { validateOperation } = await import('@/lib/operations');
    const profile = await store.getProfile(pageId);
    const directions = deriveDirections(profile!);
    expect(directions.length).toBeGreaterThanOrEqual(4);
    // The light background must also offer the dark direction.
    expect(directions.some((d) => /dark/i.test(d.name))).toBe(true);
    for (const dir of directions) {
      expect(dir.rationale.length).toBeGreaterThan(10);
      for (const op of dir.operations) {
        const res = validateOperation(op);
        expect(res.ok, `${dir.name}/${op.operation}: ${res.error}`).toBe(true);
      }
    }
  });

  it('generates variations from the measured profile and records every operation', async () => {
    const { generateRuleBasedVariations } = await import('@/lib/redesign');
    const created = await generateRuleBasedVariations(projectId, pageId);
    expect(created.length).toBeGreaterThanOrEqual(4);
    for (const v of created) {
      const ops = await store.listOperations(v.id);
      expect(ops.length, v.name).toBeGreaterThan(0);
      const refreshed = await store.getVariation(v.id);
      expect(refreshed?.undoPointer, v.name).toBe(ops.length);
      expect(refreshed?.origin).toBe('manual'); // rule-based, never labelled AI
    }
  });
});

describe('exports', () => {
  it('builds a markdown handoff that reports measured values and honesty notes', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const record = await createExport({ projectId, ownerId: OWNER, exportType: 'markdown', options: { pageId } });
    expect(record.status).toBe('pending');
    const built = await buildExport(record.id, OWNER);
    expect(built.status).toBe('ready');
    expect(built.fileName).toMatch(/\.md$/);
    expect(built.mimeType).toBe('text/markdown');
    expect(built.bytes ?? 0).toBeGreaterThan(200);

    const { getObject } = await import('@/lib/storage');
    const text = (await getObject(built.storageKey))!.toString('utf8');
    expect(text).toContain('Integration project');
    expect(text).toContain('example.com');
    // Measured evidence must appear, not just prose.
    expect(text).toMatch(/#CCCCCC|#cccccc/);
    expect(text).toMatch(/finding|recommendation/i);
  });

  it('builds a JSON token file that parses and carries the measured palette', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const { getObject } = await import('@/lib/storage');
    const built = await buildExport((await createExport({ projectId, ownerId: OWNER, exportType: 'json', options: { pageId } })).id, OWNER);
    expect(built.status).toBe('ready');
    const json = JSON.parse((await getObject(built.storageKey))!.toString('utf8')) as Record<string, unknown>;
    expect(Object.keys(json).length).toBeGreaterThan(0);
    expect(JSON.stringify(json)).toMatch(/#CCCCCC|#cccccc/);
  });

  it('builds a CSS file with custom properties and variation overrides', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const { getObject } = await import('@/lib/storage');
    const built = await buildExport(
      (await createExport({ projectId, ownerId: OWNER, exportType: 'css', options: { pageId, variationId } })).id,
      OWNER,
    );
    expect(built.status).toBe('ready');
    const css = (await getObject(built.storageKey))!.toString('utf8');
    expect(css).toContain('--');
    expect(css).toContain('!important'); // variation overrides are present
  });

  it('builds a ZIP handoff with a real archive structure', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const { getObject } = await import('@/lib/storage');
    const JSZip = (await import('jszip')).default;
    const built = await buildExport(
      (await createExport({ projectId, ownerId: OWNER, exportType: 'zip', options: { pageId, variationId, agent: 'opencode' } })).id,
      OWNER,
    );
    expect(built.status).toBe('ready');
    expect(built.mimeType).toBe('application/zip');
    const buf = await getObject(built.storageKey);
    expect(buf!.subarray(0, 2).toString()).toBe('PK');
    const zip = await JSZip.loadAsync(buf!);
    const names = Object.keys(zip.files);
    expect(names.length).toBeGreaterThan(1);
    expect(names.some((n) => n.endsWith('.md'))).toBe(true);
    expect(names.some((n) => n.endsWith('.css'))).toBe(true);
    expect(names.some((n) => n.endsWith('.json'))).toBe(true);
    // The README carries the agent-specific brief and the honesty ground rules.
    const readme = await zip.file('README.md')!.async('string');
    expect(readme.toLowerCase()).toContain('opencode');
    expect(readme).toMatch(/never modified/i);
    expect(readme).toMatch(/no file paths are asserted/i);
    const changes = JSON.parse(await zip.file('CHANGES.json')!.async('string')) as { operations: unknown[]; css: string };
    expect(changes.operations.length).toBeGreaterThan(0);
    expect(changes.css).toContain('!important');
  });

  it('builds an image export from a real capture and converts it', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const { getObject } = await import('@/lib/storage');
    const built = await buildExport(
      (await createExport({ projectId, ownerId: OWNER, exportType: 'webp', options: { screenshotIds: [shotA] } })).id,
      OWNER,
    );
    expect(built.status, `buildExport recorded an error: ${built.error}`).toBe('ready');
    expect(built.mimeType).toBe('image/webp');
    const buf = await getObject(built.storageKey);
    const info = await sharp(buf!).metadata();
    expect(info.format).toBe('webp');
    expect(info.width).toBe(1440);
  });

  it('records a real error instead of a fake success when there is nothing to export', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const record = await createExport({ projectId, ownerId: OWNER, exportType: 'png', options: { screenshotIds: ['does-not-exist'] } });
    const built = await buildExport(record.id, OWNER);
    expect(built.status).toBe('failed');
    expect(built.error).toBeTruthy();
  });

  it('refuses to build an export for another owner', async () => {
    const { createExport, buildExport } = await import('@/lib/exports');
    const record = await createExport({ projectId, ownerId: OWNER, exportType: 'markdown', options: {} });
    await expect(buildExport(record.id, 'someone-else')).rejects.toThrow(/not authorised/i);
  });
});

describe('retention', () => {
  it('purges expired temporary captures but keeps saved ones', async () => {
    const { purgeTemporaryAssets } = await import('@/lib/scanner');
    const { getObject } = await import('@/lib/storage');

    const saved = await store.getScreenshot(shotA);
    await store.updateScreenshot({ ...saved!, saved: true, temporary: false, expiresAt: null });

    const temporary = await store.getScreenshot(shotB);
    await store.updateScreenshot({ ...temporary!, expiresAt: new Date(Date.now() - 1000).toISOString() });

    const before = await getObject(temporary!.storageKey);
    expect(before).not.toBeNull();

    const { removed } = await purgeTemporaryAssets();
    expect(removed).toBeGreaterThan(0);
    expect(await store.getScreenshot(shotB)).toBeNull();
    expect(await getObject(temporary!.storageKey)).toBeNull(); // object deleted, not just the row
    expect(await store.getScreenshot(shotA)).not.toBeNull(); // saved capture survives
  });
});
