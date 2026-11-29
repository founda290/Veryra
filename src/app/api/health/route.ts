import { promises as fs } from 'node:fs';
import { getStore, supabaseConfigured } from '@/lib/store';
import { queueStats } from '@/lib/queue';
import { probeEngines } from '@/lib/browser';
import { aiStatus } from '@/lib/ai';
import { storageRoot } from '@/lib/storage';
import { hostInfo } from '@/lib/runtime';
import { json, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Check {
  ok: boolean;
  detail?: string;
  ms?: number;
}

/**
 * Liveness plus dependency health. Unauthenticated by design (ops endpoint).
 * Browser probing is opt-in via HEALTH_PROBE_BROWSER=1 because launching
 * Chromium is expensive and should not happen on every orchestrator ping.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const wantEngines = url.searchParams.get('engines') === '1' || process.env.HEALTH_PROBE_BROWSER === '1';
    const checks: Record<string, Check> = {};

    const storageStart = Date.now();
    try {
      await fs.mkdir(storageRoot(), { recursive: true });
      const probe = `${storageRoot()}/.health-${Date.now()}`;
      await fs.writeFile(probe, 'ok');
      await fs.unlink(probe);
      checks.storage = { ok: true, ms: Date.now() - storageStart };
    } catch (e) {
      checks.storage = { ok: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - storageStart };
    }

    const dbStart = Date.now();
    try {
      const store = getStore();
      await store.listProjects('00000000-0000-0000-0000-000000000000');
      checks.database = {
        ok: true,
        detail: `backend=${store.backend}${supabaseConfigured() ? ' supabase-configured' : ''}`,
        ms: Date.now() - dbStart,
      };
    } catch (e) {
      checks.database = { ok: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - dbStart };
    }

    if (wantEngines) {
      const engineStart = Date.now();
      try {
        const engines = await probeEngines();
        checks.browsers = {
          ok: engines.some((e) => e.available),
          detail: engines.map((e) => `${e.engine}:${e.available ? 'available' : 'unavailable'}`).join(' '),
          ms: Date.now() - engineStart,
        };
      } catch (e) {
        checks.browsers = { ok: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - engineStart };
      }
    }

    const queue = queueStats();
    const ai = aiStatus();
    const store = getStore();
    const host = hostInfo(store.backend);
    const healthy = Object.values(checks).every((c) => c.ok);

    return json(
      {
        status: healthy ? 'ok' : 'degraded',
        version: process.env.npm_package_version || '1.0.0',
        environment: process.env.NODE_ENV,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        checks,
        host,
        // Never empty on a serverless host: ephemeral persistence and the
        // absent browser runtime are facts an operator must see, not footnotes.
        warnings: host.warnings,
        queue: { ...queue, mode: queue.redisConfigured ? 'redis' : 'in-process' },
        ai: {
          configured: ai.configured,
          providers: ai.providers.map((p) => ({ id: p.id, models: p.models.length, circuitOpen: p.circuitOpen })),
          routing: ai.routing,
        },
      },
      { status: healthy ? 200 : 503 },
    );
  } catch (e) {
    return serverError(e, 'health check');
  }
}
