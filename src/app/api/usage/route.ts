import { getStore } from '@/lib/store';
import { queueStats } from '@/lib/queue';
import { aiStatus } from '@/lib/ai';
import { scanLimits } from '@/lib/scanner';
import { json, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Usage and quota transparency: model spend, scan volume, storage and limits. */
export async function GET() {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const store = getStore();
    const limits = scanLimits();
    const [usage, projects] = await Promise.all([store.listUsage(auth.user.id), store.listProjects(auth.user.id)]);

    let scans = 0,
      captured = 0,
      failed = 0,
      blocked = 0,
      temporary = 0,
      saved = 0;
    const activeScans: { id: string; status: string; url: string; projectId: string }[] = [];
    for (const project of projects) {
      const list = await store.listScans(project.id, auth.user.id);
      for (const s of list) {
        scans++;
        captured += s.progress.captured;
        failed += s.progress.failed;
        blocked += s.progress.blocked;
        if (['queued', 'discovering', 'capturing', 'analysing'].includes(s.status)) {
          activeScans.push({ id: s.id, status: s.status, url: s.sourceUrl, projectId: project.id });
        }
        const shots = await store.listScreenshots(s.id);
        temporary += shots.filter((x) => x.temporary && !x.saved).length;
        saved += shots.filter((x) => x.saved).length;
      }
    }

    const byProvider = usage.reduce<Record<string, { requests: number; units: number; estimatedCost: number }>>((acc, u) => {
      const key = u.provider ? `${u.provider}/${u.model}` : 'local';
      acc[key] = acc[key] || { requests: 0, units: 0, estimatedCost: 0 };
      acc[key].requests++;
      acc[key].units += u.units;
      acc[key].estimatedCost += u.estimatedCost;
      return acc;
    }, {});

    return json({
      ai: {
        configured: aiStatus().configured,
        requests: usage.length,
        units: usage.reduce((s, u) => s + u.units, 0),
        estimatedCost: Math.round(usage.reduce((s, u) => s + u.estimatedCost, 0) * 1e6) / 1e6,
        currency: 'USD (estimated from configured per-1k token prices; Veyra adds no margin)',
        byProvider: Object.entries(byProvider).map(([model, v]) => ({
          model,
          ...v,
          estimatedCost: Math.round(v.estimatedCost * 1e6) / 1e6,
        })),
        recent: usage.slice(0, 25),
      },
      scanning: { projects: projects.length, scans, captured, failed, blocked, activeScans },
      storage: { temporaryScreenshots: temporary, savedScreenshots: saved, temporaryTtlHours: limits.screenshotTtlHours },
      limits: {
        plan: limits.planId,
        planName: limits.planName,
        maxActiveScansPerUser: limits.maxActiveScans,
        maxPagesPerScan: limits.maxPages,
        maxCapturesPerScan: limits.maxCaptures,
        aiDailyTokens: limits.aiDailyTokens,
      },
      queue: { ...queueStats(), mode: queueStats().redisConfigured ? 'redis' : 'in-process' },
      note: 'Limits come from the active plan (uncapped on the self-hosted plan means your own hardware is the limit). They are enforced in code and reported when hit — Veyra does not promise unlimited scanning on a shared host.',
    });
  } catch (e) {
    return serverError(e, 'usage');
  }
}
