// Scan orchestrator + job execution.
//
// Responsibilities: validate scan requests, expand pages into capture tasks,
// apply concurrency limits, track progress honestly, retry eligible failures,
// aggregate results. Every screenshot and finding in the database comes from a
// real browser capture or a real measurement — nothing is synthesised here.
import { getStore, uid, nowIso } from './store';
import { enqueueJob } from './queue';
import { discoverPages } from './discovery';
import { capturePage, renderPreview } from './browser';
import { DEVICE_PRESETS, getDevice, DEFAULT_SCAN_CONFIG } from './devices';
import { assertUrlSafe } from './ssrf';
import { validateScanUrl, normalizeUrl } from './url-utils';
import { putObject, getObject, deleteObject, checksum, screenshotKey } from './storage';
import { thumbnail, convert, compareImages, cropRegion, type ImageFormat } from './image';
import { analyseProfile, toRecommendations } from './analysis';
import { resolvePlan } from './plans';
import { operationsToCss } from './operations';
import { logger } from './logger';
import type {
  Scan,
  ScanConfig,
  DiscoveredPage,
  CaptureTask,
  Screenshot,
  ScreenshotKind,
  DesignProfile,
  PageSection,
  JobRecord,
  BrowserEngine,
  CaptureType,
  Audit,
} from './types';

const ACTIVE_STATES = ['queued', 'discovering', 'capturing', 'analysing'];

// Limits come from the active plan (src/lib/plans.ts); an explicit environment
// variable overrides the plan for operators who need a one-off ceiling. A cap
// of 0 means uncapped — the self-hosted posture — and every consumer below
// treats it that way. /api/meta and /api/usage report the resolved numbers.
function envCap(name: string): number | null {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export interface ScanLimits {
  planId: string;
  planName: string;
  maxActiveScans: number;
  maxPages: number;
  maxCaptures: number;
  screenshotTtlHours: number;
  exportTtlHours: number;
  aiDailyTokens: number;
}

export function scanLimits(): ScanLimits {
  const plan = resolvePlan();
  return {
    planId: plan.id,
    planName: plan.name,
    maxActiveScans: envCap('MAX_ACTIVE_SCANS_PER_USER') ?? plan.maxActiveScans,
    maxPages: envCap('MAX_PAGES_PER_SCAN') ?? plan.maxPages,
    maxCaptures: envCap('MAX_CAPTURES_PER_SCAN') ?? plan.maxCaptures,
    screenshotTtlHours: envCap('SCREENSHOT_TTL_HOURS') ?? plan.screenshotTtlHours,
    exportTtlHours: envCap('EXPORT_TTL_HOURS') ?? plan.exportTtlHours,
    aiDailyTokens: envCap('AI_DAILY_TOKEN_BUDGET') ?? plan.aiDailyTokens,
  };
}

export function screenshotTtlHours(): number {
  return scanLimits().screenshotTtlHours;
}

export interface StartScanInput {
  ownerId: string;
  projectId: string;
  url: string;
  config?: Partial<ScanConfig>;
}

export type StartScanResult =
  { ok: true; scan: Scan } | { ok: false; error: string; code: 'invalid-url' | 'ssrf-blocked' | 'backpressure' | 'invalid-config' };

export function mergeConfig(partial?: Partial<ScanConfig>): ScanConfig {
  const base = { ...DEFAULT_SCAN_CONFIG } as ScanConfig;
  const merged: ScanConfig = { ...base, ...(partial || {}) };
  merged.mode = ['single', 'site', 'selected'].includes(merged.mode) ? merged.mode : base.mode;
  const limits = scanLimits();
  // maxPages 0 = "no explicit limit": on an uncapped plan the scan takes every
  // discoverable page; on a capped plan it resolves to the plan ceiling. A
  // custom positive value is always respected, within the plan cap when one
  // exists.
  const requestedPages = Math.max(0, Math.floor(merged.maxPages ?? base.maxPages));
  merged.maxPages =
    limits.maxPages > 0 ? (requestedPages > 0 ? Math.min(requestedPages, limits.maxPages) : limits.maxPages) : requestedPages;
  merged.maxDepth = Math.max(0, Math.min(6, Math.floor(merged.maxDepth ?? base.maxDepth)));
  merged.delayMs = Math.max(0, Math.min(20000, Math.floor(merged.delayMs ?? base.delayMs)));
  merged.devices = (merged.devices?.length ? merged.devices : base.devices)
    .filter((d) => DEVICE_PRESETS.some((p) => p.id === d))
    .slice(0, DEVICE_PRESETS.length);
  merged.engines = (merged.engines?.length ? merged.engines : base.engines)
    .filter((e): e is BrowserEngine => ['chromium', 'firefox', 'webkit'].includes(e))
    .slice(0, 3);
  merged.captureTypes = (merged.captureTypes?.length ? merged.captureTypes : base.captureTypes)
    .filter((c): c is CaptureType => ['full-page', 'viewport'].includes(c))
    .slice(0, 2);
  merged.excludePatterns = (merged.excludePatterns || []).map(String).slice(0, 40);
  merged.customUrls = (merged.customUrls || []).map(String).slice(0, limits.maxPages > 0 ? limits.maxPages : 1000);
  merged.readiness = ['domcontentloaded', 'load', 'networkidle'].includes(merged.readiness) ? merged.readiness : base.readiness;
  return merged;
}

export async function startScan(input: StartScanInput): Promise<StartScanResult> {
  const store = getStore();
  const validation = validateScanUrl(input.url);
  if (!validation.ok || !validation.url) return { ok: false, error: validation.error || 'Invalid URL', code: 'invalid-url' };

  const ssrf = await assertUrlSafe(validation.url);
  if (!ssrf.ok) return { ok: false, error: ssrf.error || 'URL blocked by SSRF policy', code: 'ssrf-blocked' };

  const config = mergeConfig(input.config);
  const limits = scanLimits();
  if (!config.devices.length) return { ok: false, error: 'Select at least one available device preset.', code: 'invalid-config' };
  if (!config.engines.length) return { ok: false, error: 'Select at least one browser engine.', code: 'invalid-config' };
  if (config.mode === 'selected' && !config.customUrls?.length) {
    return { ok: false, error: 'Selected-page mode requires at least one URL.', code: 'invalid-config' };
  }

  // Backpressure: per-user cap on concurrently running scans.
  const projects = await store.listProjects(input.ownerId);
  let totalActive = 0;
  for (const p of projects) {
    const scans = await store.listScans(p.id, input.ownerId);
    totalActive += scans.filter((s) => ACTIVE_STATES.includes(s.status)).length;
  }
  if (limits.maxActiveScans > 0 && totalActive >= limits.maxActiveScans) {
    return {
      ok: false,
      code: 'backpressure',
      error: `You already have ${totalActive} scan(s) in progress (limit ${limits.maxActiveScans}). Wait for one to finish and retry — no work is lost.`,
    };
  }

  const scan: Scan = {
    id: uid(),
    projectId: input.projectId,
    ownerId: input.ownerId,
    sourceUrl: validation.url,
    normalizedDomain: new URL(validation.url).hostname,
    status: 'queued',
    config,
    progress: { discovered: 0, queued: 0, captured: 0, failed: 0, skipped: 0, blocked: 0, total: 0 },
    startedAt: null,
    completedAt: null,
    errorSummary: null,
    notes: [],
    limitReached: false,
    createdAt: nowIso(),
  };
  await store.createScan(scan);
  await store.addAuditLog({
    id: uid(),
    actorId: input.ownerId,
    action: 'scan.create',
    resourceType: 'scan',
    resourceId: scan.id,
    metadata: { mode: config.mode, maxPages: config.maxPages },
    createdAt: nowIso(),
  });
  await enqueueJob({
    type: 'scan-discovery',
    ownerId: input.ownerId,
    projectId: input.projectId,
    scanId: scan.id,
    payload: { scanId: scan.id },
    priority: 3,
    maxAttempts: 2,
    idempotencyKey: `scan-discovery:${scan.id}`,
  });
  logger.info('scanner', 'scan queued', { scanId: scan.id, mode: config.mode, domain: scan.normalizedDomain });
  return { ok: true, scan };
}

// ---- job dispatch --------------------------------------------------------
export async function executeJob(job: JobRecord): Promise<void> {
  switch (job.type) {
    case 'scan-discovery':
      return runDiscovery(job);
    case 'page-capture':
      return runPageCapture(job);
    case 'section-extraction':
      return runSectionExtraction(job);
    case 'image-processing':
      return runImageProcessing(job);
    case 'visual-comparison':
      return runVisualComparison(job);
    case 'ai-analysis':
      return runAnalysis(job);
    case 'design-preview':
      return runDesignPreview(job);
    case 'export-generation':
      return runExportGeneration(job);
    default:
      throw new Error(`Unknown job type "${job.type}"`);
  }
}

function expiry(): string {
  return new Date(Date.now() + screenshotTtlHours() * 3600_000).toISOString();
}

async function persistScreenshot(
  base: Omit<Screenshot, 'id' | 'url' | 'checksum' | 'createdAt'> & { checksum?: string; createdAt?: string },
): Promise<Screenshot> {
  const store = getStore();
  const buf = await getObject(base.storageKey);
  const row: Screenshot = {
    ...base,
    id: uid(),
    checksum: base.checksum || (buf ? checksum(buf) : ''),
    createdAt: base.createdAt || nowIso(),
    url: '',
  } as Screenshot;
  row.url = `/api/screenshots/${row.id}/image`;
  return store.addScreenshot(row);
}

// ---- discovery -----------------------------------------------------------
async function runDiscovery(job: JobRecord): Promise<void> {
  const store = getStore();
  const limits = scanLimits();
  const scanId = String(job.payload.scanId || job.scanId);
  const scan = await store.getScan(scanId, job.ownerId);
  if (!scan) throw new Error(`Scan ${scanId} not found`);
  scan.status = 'discovering';
  scan.startedAt = scan.startedAt || nowIso();
  await store.updateScan(scan);

  const { pages, robotsDisallows, notes } = await discoverPages(scan.sourceUrl, scan.config);
  scan.notes = [...scan.notes, ...notes];
  if (robotsDisallows.length) {
    scan.notes.push(`robots.txt parsed (${robotsDisallows.length} disallow rule(s)); matching URLs are marked blocked, not captured.`);
  }
  if (scan.config.maxPages > 0 && pages.length >= scan.config.maxPages) {
    scan.limitReached = true;
    scan.notes.push(`Page limit (${scan.config.maxPages}) reached — this is a partial scan of the site, not a complete one.`);
  }

  const created: DiscoveredPage[] = [];
  for (const p of pages) {
    let blockedByRobots = false;
    try {
      const pathname = new URL(p.url).pathname;
      blockedByRobots = robotsDisallows.some((rule) => rule !== '/' && pathname.startsWith(rule.replace(/\*$/, '')));
    } catch {
      blockedByRobots = false;
    }
    const page: DiscoveredPage = {
      id: uid(),
      scanId: scan.id,
      url: p.url,
      normalizedUrl: normalizeUrl(p.url, { keepQuery: scan.config.includeQueryParams }) || p.url,
      depth: p.depth,
      discoverySource: p.source,
      status: blockedByRobots ? 'blocked' : 'queued',
      errorCode: blockedByRobots ? 'robots-disallow' : null,
      title: null,
      httpStatus: null,
      finalUrl: null,
    };
    await store.addPage(page);
    created.push(page);
  }

  const captureTypes: CaptureType[] = scan.config.captureTypes.length ? scan.config.captureTypes : ['full-page'];
  const tasks: CaptureTask[] = [];
  let limitHit = false;
  outer: for (const page of created.filter((p) => p.status === 'queued')) {
    for (const deviceId of scan.config.devices) {
      const device = getDevice(deviceId);
      if (!device) continue;
      for (const engine of scan.config.engines) {
        for (const captureType of captureTypes) {
          if (limits.maxCaptures > 0 && tasks.length >= limits.maxCaptures) {
            limitHit = true;
            break outer;
          }
          tasks.push({
            id: uid(),
            scanId: scan.id,
            pageId: page.id,
            browserEngine: engine,
            viewportWidth: device.width,
            viewportHeight: device.height,
            deviceScaleFactor: device.deviceScaleFactor,
            devicePreset: device.id,
            captureType,
            status: 'queued',
            attempts: 0,
            createdAt: nowIso(),
            completedAt: null,
            error: null,
          });
        }
      }
    }
  }
  if (limitHit) {
    scan.limitReached = true;
    scan.notes.push(`Capture task limit (${limits.maxCaptures}) reached; remaining device/engine combinations were not scheduled.`);
  }
  for (const t of tasks) await store.addTask(t);

  scan.progress.discovered = created.length;
  scan.progress.blocked = created.filter((p) => p.status === 'blocked').length;
  scan.progress.queued = tasks.length;
  scan.progress.total = tasks.length;
  scan.status = tasks.length ? 'capturing' : 'completed';
  scan.completedAt = tasks.length ? null : nowIso();
  if (!tasks.length) scan.notes.push('No capture tasks were created (all discovered pages were blocked or excluded).');
  await store.updateScan(scan);

  for (const t of tasks) {
    await enqueueJob({
      type: 'page-capture',
      ownerId: job.ownerId,
      projectId: job.projectId,
      scanId: scan.id,
      payload: { taskId: t.id, scanId: scan.id },
      priority: 5,
      maxAttempts: 2,
      idempotencyKey: `page-capture:${t.id}`,
    });
  }
  logger.info('scanner', 'discovery complete', { scanId: scan.id, pages: created.length, tasks: tasks.length });
}

// ---- capture -------------------------------------------------------------
async function runPageCapture(job: JobRecord): Promise<void> {
  const store = getStore();
  const taskId = String(job.payload.taskId);
  const tasks = job.scanId ? await store.listTasks(job.scanId) : [];
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Capture task ${taskId} not found`);
  const scan = await store.getScan(task.scanId, job.ownerId);
  if (!scan) throw new Error(`Scan ${task.scanId} not found`);
  const page = await store.getPage(task.pageId);
  if (!page) throw new Error(`Page ${task.pageId} not found`);
  const device = getDevice(task.devicePreset);
  if (!device) throw new Error(`Unknown device preset ${task.devicePreset}`);

  if (page.status === 'blocked') {
    task.status = 'failed';
    task.error = 'Page blocked by robots.txt policy';
    task.completedAt = nowIso();
    await store.updateTask(task);
    await updateProgress(scan.id, job.ownerId);
    return;
  }
  if (task.status === 'captured') {
    await updateProgress(scan.id, job.ownerId);
    return;
  } // idempotent re-delivery

  // Re-validate immediately before navigation (defence against DNS rebinding).
  const safe = await assertUrlSafe(page.url);
  if (!safe.ok) {
    page.status = 'blocked';
    page.errorCode = 'ssrf-blocked';
    await store.updatePage(page);
    task.status = 'failed';
    task.error = safe.error || 'Blocked by SSRF policy';
    task.completedAt = nowIso();
    await store.updateTask(task);
    await updateProgress(scan.id, job.ownerId);
    logger.warn('scanner', 'navigation blocked by SSRF policy', { url: page.url, reason: safe.error });
    return;
  }

  task.status = 'processing';
  task.attempts++;
  await store.updateTask(task);
  if (page.status !== 'captured') {
    page.status = 'processing';
    await store.updatePage(page);
  }

  try {
    const existingShots = await store.listScreenshots(scan.id);
    const isFirstForPage = !existingShots.some((s) => s.pageId === page.id && s.kind === 'capture');
    const result = await capturePage({
      url: page.url,
      device,
      engine: task.browserEngine,
      captureType: task.captureType === 'viewport' ? 'viewport' : 'full-page',
      readiness: scan.config.readiness,
      delayMs: scan.config.delayMs,
      extractSections: scan.config.extractSections && isFirstForPage,
    });

    const key = screenshotKey(scan.id, task.id, 'png');
    await putObject(key, result.png);
    const thumbKey = screenshotKey(scan.id, task.id, 'thumb.webp');
    await putObject(thumbKey, await thumbnail(result.png, 480));

    const shot = await persistScreenshot({
      scanId: scan.id,
      pageId: page.id,
      captureTaskId: task.id,
      storageKey: key,
      thumbKey,
      width: result.width,
      height: result.height,
      format: 'png',
      temporary: true,
      expiresAt: expiry(),
      saved: false,
      name: null,
      pageUrl: page.url,
      devicePreset: device.id,
      browserEngine: task.browserEngine,
      captureType: task.captureType,
      viewportWidth: device.width,
      viewportHeight: device.height,
      deviceScaleFactor: device.deviceScaleFactor,
      title: result.title || null,
      partial: result.partial,
      kind: 'capture',
      parentScreenshotId: null,
      metadata: {
        deviceName: device.name,
        deviceCategory: device.category,
        userAgent: device.userAgent ?? null,
        emulationNote: device.emulationNote,
        documentHeight: result.documentHeight,
        requestedHeight: result.requestedHeight,
        capturedHeight: result.height,
        partialCapture: result.partial,
      },
    });

    if (isFirstForPage) {
      const profile: DesignProfile = { id: uid(), pageId: page.id, ...result.profile };
      await store.saveProfile(profile);
      await store.saveHtmlSnapshot(page.id, result.html);
      page.title = result.title || null;
      page.httpStatus = result.httpStatus;
      page.finalUrl = result.finalUrl;
      await store.updatePage(page);

      if (result.sections.length) {
        const sections: PageSection[] = result.sections.map((s) => ({ id: uid(), pageId: page.id, ...s }));
        await store.addSections(sections);
        for (const section of sections) {
          try {
            const crop = await cropRegion(result.png, section.boundingBox, device.deviceScaleFactor);
            const sKey = `sections/${scan.id}/${section.id}.png`;
            await putObject(sKey, crop);
            await persistScreenshot({
              scanId: scan.id,
              pageId: page.id,
              captureTaskId: task.id,
              storageKey: sKey,
              thumbKey: null,
              width: section.boundingBox.width * device.deviceScaleFactor,
              height: section.boundingBox.height * device.deviceScaleFactor,
              format: 'png',
              temporary: true,
              expiresAt: expiry(),
              saved: false,
              name: section.sectionType,
              pageUrl: page.url,
              devicePreset: device.id,
              browserEngine: task.browserEngine,
              captureType: 'section',
              viewportWidth: device.width,
              viewportHeight: device.height,
              deviceScaleFactor: device.deviceScaleFactor,
              title: result.title || null,
              partial: false,
              kind: 'section',
              parentScreenshotId: shot.id,
              metadata: {
                sectionId: section.id,
                sectionType: section.sectionType,
                confidence: section.confidence,
                boundingBox: section.boundingBox,
              },
            });
          } catch (e) {
            logger.warn('scanner', 'section crop failed', {
              pageId: page.id,
              section: section.sectionType,
              error: String(e).slice(0, 200),
            });
          }
        }
      }
    }

    page.status = 'captured';
    await store.updatePage(page);
    task.status = 'captured';
    task.completedAt = nowIso();
    task.error = null;
    await store.updateTask(task);
    logger.info('scanner', 'capture complete', {
      taskId: task.id,
      page: page.url,
      device: device.id,
      engine: task.browserEngine,
      bytes: result.png.length,
      width: result.width,
      height: result.height,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    task.status = 'failed';
    task.error = msg.slice(0, 500);
    task.completedAt = nowIso();
    await store.updateTask(task);
    const anyCaptured = (await store.listScreenshots(scan.id)).some((s) => s.pageId === page.id && s.kind === 'capture');
    page.status = anyCaptured ? 'captured' : 'failed';
    page.errorCode = /timeout/i.test(msg)
      ? 'timeout'
      : /not available|Requires Playwright/i.test(msg)
        ? 'engine-unavailable'
        : /net::|ERR_/i.test(msg)
          ? 'navigation-error'
          : 'capture-error';
    await store.updatePage(page);
    logger.warn('scanner', 'capture failed', { taskId: task.id, page: page.url, error: msg.slice(0, 300) });
  }
  await updateProgress(scan.id, job.ownerId);
}

async function updateProgress(scanId: string, ownerId: string): Promise<void> {
  const store = getStore();
  const scan = await store.getScan(scanId, ownerId);
  if (!scan) return;
  const tasks = await store.listTasks(scanId);
  const pages = await store.listPages(scanId);
  scan.progress = {
    discovered: pages.length,
    queued: tasks.filter((t) => t.status === 'queued' || t.status === 'processing').length,
    captured: tasks.filter((t) => t.status === 'captured').length,
    failed: tasks.filter((t) => t.status === 'failed').length,
    skipped: pages.filter((p) => p.status === 'skipped').length,
    blocked: pages.filter((p) => p.status === 'blocked').length,
    total: tasks.length,
  };
  const terminal = tasks.length > 0 && tasks.every((t) => t.status === 'captured' || t.status === 'failed');
  if (!terminal || !ACTIVE_STATES.includes(scan.status)) {
    await store.updateScan(scan);
    return;
  }

  scan.completedAt = nowIso();
  const failedPages = pages.filter((p) => p.status === 'failed');
  const capturedPages = pages.filter((p) => p.status === 'captured');
  if (failedPages.length) {
    scan.errorSummary = `${failedPages.length} of ${pages.length} page(s) failed: ${failedPages
      .slice(0, 3)
      .map((p) => `${p.url} (${p.errorCode || 'unknown'})`)
      .join('; ')}${failedPages.length > 3 ? '; …' : ''}`;
  }
  scan.notes.push(
    `Result: ${capturedPages.length} page(s) captured, ${failedPages.length} failed, ${scan.progress.blocked} blocked, ${scan.progress.captured}/${scan.progress.total} capture task(s) succeeded.`,
  );
  if (scan.progress.captured === 0) {
    scan.status = 'failed';
    scan.errorSummary = scan.errorSummary || 'No capture task succeeded. Check the target URL is publicly reachable from the worker.';
    await store.updateScan(scan);
    logger.error('scanner', 'scan failed: no captures', { scanId });
    return;
  }
  scan.status = 'analysing';
  await store.updateScan(scan);
  for (const p of capturedPages) {
    await enqueueJob({
      type: 'ai-analysis',
      ownerId,
      projectId: scan.projectId,
      scanId,
      payload: { pageId: p.id, scanId, scope: 'page' },
      priority: 6,
      maxAttempts: 2,
      idempotencyKey: `ai-analysis:${scanId}:${p.id}`,
    });
  }
  scan.status = 'completed';
  await store.updateScan(scan);
  logger.info('scanner', 'scan finalised', { scanId, pages: pages.length, captured: scan.progress.captured, failed: scan.progress.failed });
}

// ---- section extraction --------------------------------------------------
export async function runSectionExtraction(job: JobRecord): Promise<void> {
  const store = getStore();
  const { screenshotId, sectionIds, region } = job.payload as {
    screenshotId: string;
    sectionIds?: string[];
    region?: { x: number; y: number; width: number; height: number };
  };
  const shot = await store.getScreenshot(screenshotId);
  if (!shot) throw new Error(`Screenshot ${screenshotId} not found`);
  const buf = await getObject(shot.storageKey);
  if (!buf) throw new Error(`Screenshot object missing for ${screenshotId}`);

  // Manual region selection: crop exactly what the user drew.
  if (region) {
    const scale = shot.deviceScaleFactor || 1;
    const crop = await cropRegion(buf, region, scale);
    const key = `regions/${shot.scanId || shot.pageId}/${shot.id}-${Date.now()}.png`;
    await putObject(key, crop);
    const created = await persistScreenshot({
      ...shot,
      storageKey: key,
      thumbKey: null,
      width: Math.round(region.width * scale),
      height: Math.round(region.height * scale),
      kind: 'section',
      parentScreenshotId: shot.id,
      captureType: 'region',
      name: `region ${Math.round(region.width)}×${Math.round(region.height)}`,
      temporary: true,
      expiresAt: expiry(),
      saved: false,
      metadata: { region, manualSelection: true, scale },
    });
    logger.info('scanner', 'manual region cropped', { screenshotId, key: created.storageKey });
    return;
  }

  const sections = (await store.listSections(shot.pageId)).filter((s) => !sectionIds?.length || sectionIds.includes(s.id));
  if (!sections.length) throw new Error('No matching sections detected on this page — use the manual region selector instead');
  for (const section of sections) {
    const crop = await cropRegion(buf, section.boundingBox, shot.deviceScaleFactor || 1);
    const key = `sections/${shot.scanId}/${section.id}-${Date.now()}.png`;
    await putObject(key, crop);
    await persistScreenshot({
      ...shot,
      storageKey: key,
      thumbKey: null,
      width: section.boundingBox.width,
      height: section.boundingBox.height,
      kind: 'section',
      parentScreenshotId: shot.id,
      captureType: 'section',
      name: section.sectionType,
      temporary: true,
      expiresAt: expiry(),
      saved: false,
      metadata: { sectionId: section.id, sectionType: section.sectionType, confidence: section.confidence },
    });
  }
  logger.info('scanner', 'section extraction complete', { screenshotId, sections: sections.length });
}

// ---- image processing ----------------------------------------------------
async function runImageProcessing(job: JobRecord): Promise<void> {
  const store = getStore();
  const { screenshotId, formats } = job.payload as { screenshotId: string; formats: ImageFormat[] };
  const shot = await store.getScreenshot(screenshotId);
  if (!shot) throw new Error(`Screenshot ${screenshotId} not found`);
  const buf = await getObject(shot.storageKey);
  if (!buf) throw new Error(`Screenshot object missing for ${screenshotId}`);
  for (const format of formats || []) {
    const out = await convert(buf, format, 88);
    const key = `processed/${shot.scanId}/${shot.id}.${format === 'jpeg' ? 'jpg' : format}`;
    await putObject(key, out);
    await persistScreenshot({
      ...shot,
      storageKey: key,
      thumbKey: null,
      format,
      kind: shot.kind,
      parentScreenshotId: shot.id,
      temporary: true,
      expiresAt: expiry(),
      saved: false,
      metadata: { ...(shot.metadata || {}), convertedFrom: shot.id, bytes: out.length },
    });
  }
  logger.info('scanner', 'image processing complete', { screenshotId, formats: (formats || []).join(',') });
}

// ---- visual comparison ---------------------------------------------------
export async function compareScreenshots(
  aId: string,
  bId: string,
  masks?: { x: number; y: number; width: number; height: number }[],
): Promise<{ ids: Record<string, string>; diffPercentage: number }> {
  const store = getStore();
  const [a, b] = [await store.getScreenshot(aId), await store.getScreenshot(bId)];
  if (!a || !b) throw new Error('Comparison source screenshots not found');
  const [aBuf, bBuf] = [await getObject(a.storageKey), await getObject(b.storageKey)];
  if (!aBuf || !bBuf) throw new Error('Comparison source objects missing');
  const cmp = await compareImages(aBuf, bBuf, { masks });
  const artifacts: { kind: ScreenshotKind; buf: Buffer; width: number; height: number }[] = [
    { kind: 'heatmap', buf: cmp.heatmapPng, width: cmp.width, height: cmp.height },
    { kind: 'overlay', buf: cmp.overlayPng, width: cmp.width, height: cmp.height },
    { kind: 'side-by-side', buf: cmp.sideBySidePng, width: cmp.width * 2 + 8, height: cmp.height },
  ];
  const ids: Record<string, string> = {};
  for (const art of artifacts) {
    const key = `comparisons/${a.scanId}/${aId}-${bId}-${art.kind}.png`;
    await putObject(key, art.buf);
    const row = await persistScreenshot({
      ...a,
      storageKey: key,
      thumbKey: null,
      format: 'png',
      width: art.width,
      height: art.height,
      kind: art.kind,
      parentScreenshotId: a.id,
      captureType: 'region',
      temporary: true,
      expiresAt: expiry(),
      saved: false,
      name: `${art.kind} ${aId.slice(0, 8)}↔${bId.slice(0, 8)}`,
      metadata: {
        comparedWith: bId,
        diffPercentage: cmp.diffPercentage,
        changedPixels: cmp.changedPixels,
        totalPixels: cmp.totalPixels,
        identical: cmp.identical,
        dimensionMismatch: cmp.dimensionMismatch,
        maskedRegions: cmp.maskedRegions,
        toleranceApplied: true,
      },
    });
    ids[art.kind] = row.id;
  }
  logger.info('scanner', 'comparison complete', { aId, bId, diffPercentage: cmp.diffPercentage });
  return { ids, diffPercentage: cmp.diffPercentage };
}

async function runVisualComparison(job: JobRecord): Promise<void> {
  const { aId, bId, masks } = job.payload as {
    aId: string;
    bId: string;
    masks?: { x: number; y: number; width: number; height: number }[];
  };
  await compareScreenshots(aId, bId, masks);
}

// ---- design analysis -----------------------------------------------------
export async function analysePage(job: {
  ownerId: string;
  projectId: string;
  pageId: string;
  scanId?: string;
  scope?: Audit['scope'];
  category?: string;
  devicePreset?: string;
  sectionId?: string;
}): Promise<{ auditId: string; findings: number; aiEnhanced: boolean }> {
  const store = getStore();
  const page = await store.getPage(job.pageId);
  if (!page) throw new Error(`Page ${job.pageId} not found`);
  const profile = await store.getProfile(job.pageId);
  if (!profile) throw new Error(`No design profile for this page — capture it first (scanning extracts profiles during capture).`);
  const deviceLabel = job.devicePreset ? (getDevice(job.devicePreset)?.name ?? job.devicePreset) : 'captured devices';

  const auditId = uid();
  const audit: Audit = {
    id: auditId,
    projectId: job.projectId,
    scanId: page.scanId,
    pageId: job.pageId,
    category: job.category || 'design',
    status: 'pending',
    scope: job.scope || 'page',
    summary: null,
    aiEnhanced: false,
    aiModel: null,
    devicePreset: job.devicePreset ?? null,
    sectionId: job.sectionId ?? null,
    createdAt: nowIso(),
  };
  await store.createAudit(audit);

  let drafts = analyseProfile(profile, page.url, deviceLabel);
  const scopeFilter: Record<string, string[]> = {
    typography: ['typography'],
    colour: ['colour'],
    spacing: ['spacing'],
    responsive: ['responsiveness', 'layout'],
    accessibility: ['accessibility'],
  };
  const allowedCategories = job.scope ? scopeFilter[job.scope] : undefined;
  if (allowedCategories) drafts = drafts.filter((d) => allowedCategories.includes(d.category));
  const recs = toRecommendations(drafts, auditId, job.pageId);
  await store.addRecommendations(recs);

  let summary = summarise(recs, page.url);
  let aiModel: string | null = null;
  try {
    const { runAi } = await import('./ai');
    const shots = (await store.listScreenshots(page.scanId)).filter((s) => s.pageId === job.pageId && s.kind === 'capture');
    const images: { data: Buffer; mediaType: string }[] = [];
    if (shots[0]) {
      const buf = await getObject(shots[0].storageKey);
      if (buf) images.push({ data: buf, mediaType: 'image/png' });
    }
    const res = await runAi({
      task: images.length ? 'vision' : 'text',
      system:
        'You are a senior product designer reviewing measured website design data. Write 3-6 concise sentences. Never invent measurements — reason only from the supplied data and image.',
      user: [
        `Page: ${page.url}`,
        `Device context: ${deviceLabel}`,
        `Measured design profile: ${JSON.stringify(profile).slice(0, 4000)}`,
        `Deterministic findings: ${JSON.stringify(recs.map((r) => ({ category: r.category, priority: r.priority, description: r.description }))).slice(0, 3000)}`,
        'Task: summarise the design audit for the team — strongest aspect, what to fix first, and why.',
      ].join('\n'),
      images,
      ownerId: job.ownerId,
      projectId: job.projectId,
      maxTokens: 700,
      // The narrative is a pure function of the measured profile, the
      // findings and the capture, so an identical re-audit reuses the answer.
      cache: true,
    });
    summary = `${summary}\n\nAI narrative (${res.providerId}/${res.model}): ${res.text.trim()}`;
    aiModel = `${res.providerId}/${res.model}`;
  } catch (e) {
    const { isAiUnavailable } = await import('./ai');
    if (!isAiUnavailable(e)) logger.warn('scanner', 'AI narrative failed', { pageId: job.pageId, error: String(e).slice(0, 200) });
    summary +=
      '\n\nAI narrative unavailable (no configured provider or provider error). The findings above are complete, measured values — see AI-ORCHESTRATION.md to enable narrative analysis.';
  }

  audit.status = 'completed';
  audit.summary = summary;
  audit.aiModel = aiModel;
  audit.aiEnhanced = Boolean(aiModel);
  await store.updateAudit(audit);
  logger.info('scanner', 'analysis complete', { pageId: job.pageId, findings: recs.length, aiEnhanced: Boolean(aiModel) });
  return { auditId, findings: recs.length, aiEnhanced: Boolean(aiModel) };
}

async function runAnalysis(job: JobRecord): Promise<void> {
  const p = job.payload as { pageId: string; scope?: Audit['scope']; category?: string; devicePreset?: string; sectionId?: string };
  await analysePage({
    ownerId: job.ownerId,
    projectId: job.projectId,
    pageId: p.pageId,
    scanId: job.scanId ?? undefined,
    scope: p.scope,
    category: p.category,
    devicePreset: p.devicePreset,
    sectionId: p.sectionId,
  });
}

function summarise(recs: { priority: string; description: string }[], url: string): string {
  if (!recs.length) {
    return `No measured issues found for ${url}. Veyra's deterministic checks cover contrast, type scale, font count, spacing system, horizontal overflow, container width, alt text, form labels, heading order and touch-target size. Absence of findings is not a guarantee the design is optimal.`;
  }
  const counts = recs.reduce<Record<string, number>>((acc, r) => {
    acc[r.priority] = (acc[r.priority] || 0) + 1;
    return acc;
  }, {});
  const order = ['critical', 'high', 'medium', 'low', 'informational'];
  const parts = order.filter((p) => counts[p]).map((p) => `${counts[p]} ${p}`);
  const first = recs.find((r) => r.priority === 'critical' || r.priority === 'high') || recs[0];
  return `${recs.length} finding(s) for ${url} — ${parts.join(', ')}. Fix first: ${first.description}`;
}

// ---- redesign preview ----------------------------------------------------
export async function renderVariationPreview(variationId: string, devicePreset?: string): Promise<Screenshot> {
  const store = getStore();
  const variation = await store.getVariation(variationId);
  if (!variation) throw new Error(`Variation ${variationId} not found`);
  const html = await store.getHtmlSnapshot(variation.pageId);
  if (!html) throw new Error('No HTML snapshot for this page — re-run the scan to capture one before rendering previews');
  const ops = await store.listOperations(variationId).then((list) => list.filter((o) => o.operationOrder <= variation.undoPointer));
  const css = operationsToCss(ops.map((o) => o.operationPayload as never));
  const device = getDevice(devicePreset || 'desktop-1440') || DEVICE_PRESETS[0];
  // The preview row must point at a real page and scan: `screenshots.scan_id` is
  // a non-nullable uuid foreign key, so an empty placeholder would be rejected
  // by Postgres after the PNG had already been written to object storage.
  const page = await store.getPage(variation.pageId);
  if (!page) throw new Error(`Page ${variation.pageId} no longer exists — re-run the scan before rendering previews`);
  try {
    const { png, width, height } = await renderPreview(html, css, device);
    const key = `previews/${variation.projectId}/${variationId}-${device.id}-r${variation.revision}.png`;
    await putObject(key, png);
    const shot = await persistScreenshot({
      scanId: page.scanId,
      pageId: variation.pageId,
      captureTaskId: null,
      storageKey: key,
      thumbKey: null,
      width,
      height,
      format: 'png',
      temporary: false,
      expiresAt: null,
      saved: true,
      name: `${variation.name} · ${device.name}`,
      pageUrl: page.url,
      devicePreset: device.id,
      browserEngine: 'chromium',
      captureType: 'full-page',
      viewportWidth: device.width,
      viewportHeight: device.height,
      deviceScaleFactor: device.deviceScaleFactor,
      title: variation.name,
      partial: false,
      kind: 'preview',
      parentScreenshotId: null,
      metadata: {
        variationId,
        revision: variation.revision,
        operations: ops.length,
        cssBytes: css.length,
        isolatedPreview: true,
        originalSiteUntouched: true,
      },
    });
    // Re-read before writing: the user may have applied, undone or redone
    // operations while this render was in flight. Writing the stale object back
    // would silently roll their revision pointer and design tokens.
    const current = await store.getVariation(variationId);
    if (!current) {
      logger.warn('scanner', 'preview rendered but the variation was deleted meanwhile', { variationId, screenshotId: shot.id });
      return shot;
    }
    const stale = current.revision !== variation.revision || current.undoPointer !== variation.undoPointer;
    if (stale) {
      // Keep the artefact (it records the revision it was rendered from) but do
      // not present it as the current state of the variation.
      logger.warn('scanner', 'preview is stale — variation changed during render', {
        variationId,
        renderedRevision: variation.revision,
        currentRevision: current.revision,
        screenshotId: shot.id,
      });
    } else {
      await store.updateVariation({ ...current, previewScreenshotId: shot.id, status: 'rendered', updatedAt: nowIso() });
    }
    logger.info('scanner', 'preview rendered', { variationId, device: device.id, operations: ops.length, stale });
    return shot;
  } catch (e) {
    const current = await store.getVariation(variationId);
    if (current && current.revision === variation.revision) {
      await store.updateVariation({ ...current, status: 'failed', updatedAt: nowIso() });
    }
    throw e;
  }
}

async function runDesignPreview(job: JobRecord): Promise<void> {
  const { variationId, devicePreset } = job.payload as { variationId: string; devicePreset?: string };
  await renderVariationPreview(variationId, devicePreset);
}

// ---- export --------------------------------------------------------------
async function runExportGeneration(job: JobRecord): Promise<void> {
  const { buildExport } = await import('./exports');
  await buildExport(String(job.payload.exportId), job.ownerId);
}

// ---- maintenance ---------------------------------------------------------
/** Delete expired temporary screenshots and their objects. Run by worker/cron. */
export async function purgeTemporaryAssets(): Promise<{ removed: number }> {
  const store = getStore();
  const expired = await store.expiredScreenshots(nowIso());
  let removed = 0;
  for (const shot of expired) {
    await deleteObject(shot.storageKey);
    if (shot.thumbKey) await deleteObject(shot.thumbKey);
    await store.deleteScreenshot(shot.id);
    removed++;
  }
  if (removed) logger.info('scanner', 'purged expired temporary screenshots', { removed });
  return { removed };
}
