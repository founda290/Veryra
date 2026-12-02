import { DEVICE_PRESETS, BROWSER_PROFILES, DEFAULT_SCAN_CONFIG } from '@/lib/devices';
import { probeEngines } from '@/lib/browser';
import { OPERATION_TYPES } from '@/lib/operations';
import { SKILLS } from '@/lib/skills';
import { SUPPORTED_FORMATS } from '@/lib/image';
import { aiStatus } from '@/lib/ai';
import { queueStats } from '@/lib/queue';
import { scanLimits } from '@/lib/scanner';
import { getStore, supabaseConfigured } from '@/lib/store';
import { hostInfo } from '@/lib/runtime';
import { storageInfo } from '@/lib/storage';
import { workerDispatchInfo } from '@/lib/worker-dispatch';
import { supabaseAuthConfigured, localAuthAllowed } from '@/lib/auth';
import { json, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Reference data for the UI: device presets, probed engine availability,
 * scan limits, operation vocabulary, skills and system capability flags.
 * Availability is probed, never asserted from static config.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const wantEngines = url.searchParams.get('engines') === '1';
    const engines = wantEngines
      ? await probeEngines()
      : BROWSER_PROFILES.map((p) => ({ engine: p.engine, available: p.available, detail: p.availabilityNote }));
    const store = getStore();
    const limits = scanLimits();
    return json({
      devices: DEVICE_PRESETS,
      browserProfiles: BROWSER_PROFILES,
      engines,
      defaultScanConfig: DEFAULT_SCAN_CONFIG,
      limits: {
        plan: limits.planId,
        planName: limits.planName,
        maxPagesPerScan: limits.maxPages,
        maxCapturesPerScan: limits.maxCaptures,
        maxActiveScansPerUser: limits.maxActiveScans,
        screenshotTtlHours: limits.screenshotTtlHours,
        exportTtlHours: limits.exportTtlHours,
        aiDailyTokens: limits.aiDailyTokens,
      },
      operations: OPERATION_TYPES,
      exportFormats: SUPPORTED_FORMATS,
      exportTypes: ['markdown', 'json', 'css', 'pdf', 'zip', ...SUPPORTED_FORMATS],
      skills: SKILLS.map((s) => ({
        id: s.id,
        name: s.name,
        purpose: s.purpose,
        source: s.source,
        license: s.license,
        version: s.version,
        supportedTasks: s.supportedTasks,
        limitations: s.limitations,
        dependencies: s.dependencies,
        keywords: s.keywords,
        trusted: s.trusted,
      })),
      system: {
        store: store.backend,
        objectStore: storageInfo(),
        host: hostInfo(store.backend, storageInfo().remote, workerDispatchInfo().configured),
        supabaseConfigured: supabaseConfigured(),
        auth: supabaseAuthConfigured() ? 'supabase' : localAuthAllowed() ? 'local' : 'none',
        queue: { ...queueStats(), mode: queueStats().redisConfigured ? 'redis' : 'in-process' },
        workerDispatch: workerDispatchInfo(),
        ai: aiStatus(),
      },
    });
  } catch (e) {
    return serverError(e, 'meta');
  }
}
