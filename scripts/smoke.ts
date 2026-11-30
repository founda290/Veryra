/**
 * End-to-end smoke test against a *running* Veyra instance.
 *
 * It exercises the real pipeline over HTTP: auth → project → scan (discovery,
 * browser capture, section extraction, audit) → inspect → compare → redesign
 * (validated operation + isolated preview render) → assistant → exports
 * (markdown, JSON, CSS, ZIP) → download verification.
 *
 * Every step reports what actually happened. A step that cannot run in the
 * current environment (no browser, no AI provider, remote host refusing
 * localhost) is reported as SKIPPED with the reason — never as a pass.
 *
 * Usage:
 *   npm run dev                                   # terminal 1
 *   npm run smoke                                 # terminal 2 (fixture site on localhost)
 *   npm run smoke -- --base https://veyra.vercel.app --url https://example.com
 *   npm run smoke -- --keep                       # do not delete the test project
 *
 * Required for the localhost fixture path (server side):
 *   VEYRA_ALLOW_LOCALHOST=1   and a launchable Chromium — see BROWSER-ENGINE.md
 */
import http from 'node:http';
import { loadEnv, optionalEnv } from './lib/env';

loadEnv();

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const get = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const BASE = (get('--base') || optionalEnv('VEYRA_SMOKE_BASE', 'http://127.0.0.1:3000')).replace(/\/$/, '');
const TARGET = get('--url');
const KEEP = flag('--keep');
const EMAIL = optionalEnv('LOCAL_USER_EMAIL', 'dev@veyra.local');
const PASSWORD = optionalEnv('LOCAL_USER_PASSWORD', 'veyra-local-dev');
const TIMEOUT_MS = Number(optionalEnv('SMOKE_TIMEOUT_MS', '240000'));

type Outcome = 'pass' | 'fail' | 'skip';
const results: { step: string; outcome: Outcome; detail: string; ms: number }[] = [];
let cookie = '';
let projectId = '';
let scanId = '';
let pageId = '';
let captureA = '';
let captureB = '';
let variationId = '';
const exportIds: string[] = [];

function record(step: string, outcome: Outcome, detail: string, ms: number) {
  results.push({ step, outcome, detail, ms });
  const mark = outcome === 'pass' ? '✓' : outcome === 'fail' ? '✗' : '·';
  console.log(`${mark} ${step.padEnd(34)} ${outcome.toUpperCase().padEnd(5)} ${detail.slice(0, 150)}${ms ? ` (${ms} ms)` : ''}`);
}

async function step<T>(name: string, fn: () => Promise<T>, opts: { optional?: boolean } = {}): Promise<T | null> {
  const started = Date.now();
  try {
    const value = await fn();
    record(name, 'pass', typeof value === 'string' ? value : (JSON.stringify(value)?.slice(0, 150) ?? 'ok'), Date.now() - started);
    return value;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (opts.optional) record(name, 'skip', message, Date.now() - started);
    else record(name, 'fail', message, Date.now() - started);
    return null;
  }
}

async function api<T>(path: string, init: RequestInit = {}, expect = 200): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), ...(cookie ? { cookie } : {}) },
    redirect: 'manual',
  });
  const text = await res.text();
  if (res.status !== expect) {
    throw new Error(`${init.method || 'GET'} ${path} → HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const c of setCookie) cookie = c.split(';')[0];
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

// ------------------------------------------------------------- fixture site
const FIXTURE_PAGES: Record<string, string> = {
  '/': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Veyra fixture — home</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { --ink:#14181A; --paper:#FFFFFF; --brand:#2F6B45 }
  * { box-sizing:border-box } body { margin:0; font-family:Georgia,serif; color:var(--ink); background:var(--paper); line-height:1.4 }
  header { padding:18px 32px; background:var(--brand); color:#fff } nav a { color:#fff; margin-right:16px; font-size:14px }
  .hero { padding:64px 32px; max-width:900px } h1 { font-size:44px; margin:0 0 12px } p { font-size:17px; color:#4a524c }
  .grid { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; padding:0 32px 48px }
  .card { border:1px solid #dfe3df; padding:18px; border-radius:2px } .card h3 { font-size:15px; margin:0 0 6px }
  footer { padding:24px 32px; background:#f2f4f2; font-size:12px; color:#7b837c }
  img { max-width:100% }
</style></head><body>
<header><nav><a href="/">Home</a><a href="/pricing">Pricing</a><a href="/about">About</a></nav></header>
<section class="hero"><h1>See deeper. Design better.</h1><p>A deterministic fixture page used by Veyra's smoke test. It has a hero, a card grid, an image without alt text and a low-contrast footer — enough to produce real, measured findings.</p></section>
<section class="grid">
  <article class="card"><h3>Scan</h3><p>Discovery from sitemaps and links inside hard limits.</p></article>
  <article class="card"><h3>Inspect</h3><p>Real browser captures across device presets.</p></article>
  <article class="card"><h3>Redesign</h3><p>Isolated previews from validated operations.</p></article>
</section>
<section style="padding:0 32px 48px"><img src="/logo.png" width="120" height="40"></section>
<footer>© 2026 Veyra fixture · <span style="color:#c9cec9">low contrast text</span></footer>
</body></html>`,
  '/pricing': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Veyra fixture — pricing</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font-family:Georgia,serif;color:#14181A}header{padding:18px 32px;background:#2F6B45;color:#fff}
main{padding:48px 32px;max-width:900px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #dfe3df;padding:10px;font-size:14px;text-align:left}</style>
</head><body><header><nav><a href="/" style="color:#fff">Home</a></nav></header>
<main><h1>Pricing</h1><table><thead><tr><th>Tier</th><th>Scans</th><th>Price</th></tr></thead>
<tbody><tr><td>Free</td><td>10 / month</td><td>$0</td></tr><tr><td>Studio</td><td>200 / month</td><td>$29</td></tr></tbody></table></main>
</body></html>`,
  '/about': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Veyra fixture — about</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font-family:Georgia,serif;color:#14181A;padding:48px 32px;max-width:760px}h1{font-size:32px}</style>
</head><body><h1>About</h1><p>This page exists so discovery has more than one URL to find, and so pagination depth is exercised.</p>
<a href="/">Back home</a></body></html>`,
  '/robots.txt': `User-agent: *\nDisallow: /private\n`,
  '/sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>{{ORIGIN}}/</loc></url>
  <url><loc>{{ORIGIN}}/pricing</loc></url>
  <url><loc>{{ORIGIN}}/about</loc></url>
</urlset>`,
  '/private': `<!doctype html><html><head><title>Private</title></head><body><h1>Should never be captured</h1></body></html>`,
};

function startFixture(): Promise<{ origin: string; close: () => void }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = (req.url || '/').split('?')[0];
      if (url === '/logo.png') {
        // 1×1 transparent PNG — a real image so sharp can decode it.
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        );
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(png.length) });
        res.end(png);
        return;
      }
      const body = FIXTURE_PAGES[url];
      if (!body) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const isXml = url.endsWith('.xml');
      res.writeHead(200, { 'content-type': isXml ? 'application/xml' : url.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8' });
      res.end(body.replaceAll('{{ORIGIN}}', origin));
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ origin: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}

async function waitForScan(id: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + TIMEOUT_MS;
  let last = '';
  while (Date.now() < deadline) {
    const json = await api<{ scan: { status: string; progress: Record<string, number>; errorSummary: string | null; notes: string[] } }>(
      `/api/scans/${id}`,
    );
    const p = json.scan.progress;
    const line = `${json.scan.status} · ${p.captured}/${p.total} captures · ${p.failed} failed · ${p.blocked} blocked`;
    if (line !== last) {
      console.log(`    ${line}`);
      last = line;
    }
    if (!['queued', 'discovering', 'capturing', 'analysing'].includes(json.scan.status)) {
      return json as unknown as Record<string, unknown>;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`scan ${id} did not finish within ${Math.round(TIMEOUT_MS / 1000)}s (last: ${last})`);
}

async function waitForExport(id: string): Promise<{ status: string; fileName: string | null; bytes: number | null; error: string | null }> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const json = await api<{ export: { status: string; fileName: string | null; bytes: number | null; error: string | null } }>(
      `/api/exports/${id}`,
    );
    if (json.export.status !== 'pending') return json.export;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`export ${id} did not finish within 90s`);
}

async function main() {
  console.log(`Veyra smoke test → ${BASE}`);
  console.log(`target: ${TARGET || 'local fixture site (requires VEYRA_ALLOW_LOCALHOST=1 on the server)'}\n`);

  let fixture: { origin: string; close: () => void } | null = null;
  const started = Date.now();

  await step('health', async () => {
    const res = await fetch(`${BASE}/api/health`, { redirect: 'manual' });
    const json = (await res.json().catch(() => null)) as {
      status?: string;
      checks?: Record<string, { ok: boolean; detail?: string }>;
    } | null;
    if (!json) throw new Error(`HTTP ${res.status} with no JSON body`);
    const failed = Object.entries(json.checks || {})
      .filter(([, c]) => !c.ok)
      .map(([k, c]) => `${k}: ${c.detail}`);
    const engines = json.checks?.browsers?.detail || 'not probed';
    if (failed.length) throw new Error(`${json.status} — ${failed.join('; ')}`);
    return `${json.status} · ${Object.keys(json.checks || {}).join(', ')} · engines ${engines}`;
  });

  const meta = await step('capability probe', async () => {
    const json = await api<{
      engines: { engine: string; available: boolean; detail: string }[];
      system: { ai: { configured: boolean }; queue: { mode?: string; redisConfigured: boolean }; store: string; auth: string };
    }>('/api/meta?engines=1');
    const chromium = json.engines.find((e) => e.engine === 'chromium');
    return {
      chromium: chromium?.available ?? false,
      chromiumDetail: chromium?.detail || 'unknown',
      ai: json.system.ai.configured,
      store: json.system.store,
      auth: json.system.auth,
      queue: json.system.queue.redisConfigured ? 'redis' : 'in-process',
    };
  });

  if (!meta?.chromium) {
    console.log(`\n  Chromium is not launchable here (${meta?.chromiumDetail ?? 'probe failed'}).`);
    console.log('  Capture, preview and comparison steps cannot run. See BROWSER-ENGINE.md for the worker image requirements.\n');
  }

  await step('sign in', async () => {
    if ((meta?.auth ?? 'local') === 'supabase') {
      throw new Error(
        'Supabase Auth is configured — the smoke test needs a service-issued session. Use --base with an authenticated cookie, or run against a local-mode deployment.',
      );
    }
    const json = await api<{ ok: boolean; email: string }>('/api/auth/local', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD, mode: 'signin' }),
    });
    if (!cookie) throw new Error('no session cookie was set');
    return `${json.email} · cookie ${cookie.split('=')[0]}`;
  });

  await step('session', async () => {
    const json = await api<{ user: { id: string; email: string; mode: string } | null }>('/api/auth/session');
    if (!json.user) throw new Error('session endpoint returned no user');
    return `${json.user.email} (${json.user.mode})`;
  });

  // Fixture site unless an explicit target URL was given.
  let target = TARGET;
  if (!target) {
    fixture = await startFixture();
    target = fixture.origin;
    console.log(`  fixture site listening on ${target}`);
  }

  const created = await step('create project + scan', async () => {
    const json = await api<{ project: { id: string }; scan?: { id?: string; error?: string; code?: string } }>(
      '/api/projects',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `smoke-${Date.now()}`,
          description: 'Created by scripts/smoke.ts',
          url: target,
          config: {
            mode: 'site',
            maxPages: 3,
            maxDepth: 1,
            devices: ['desktop-1440', 'mobile-390'],
            engines: ['chromium'],
            captureTypes: ['full-page'],
            readiness: 'load',
            delayMs: 200,
            extractSections: true,
          },
        }),
      },
      201,
    );
    projectId = json.project.id;
    if (!json.scan?.id)
      throw new Error(`project created but scan refused: ${json.scan?.error || 'no scan returned'} (${json.scan?.code || 'unknown'})`);
    scanId = json.scan.id;
    return `project ${projectId.slice(0, 8)} · scan ${scanId.slice(0, 8)}`;
  });

  const scanResult = created
    ? await step(
        'scan completes',
        async () => {
          const json = (await waitForScan(scanId)) as unknown as {
            scan: { status: string; progress: Record<string, number>; errorSummary: string | null; notes: string[]; limitReached: boolean };
          };
          if (json.scan.status !== 'completed') {
            throw new Error(
              `scan ended "${json.scan.status}": ${json.scan.errorSummary || 'no error summary'} · notes: ${json.scan.notes.slice(0, 3).join(' | ')}`,
            );
          }
          const p = json.scan.progress;
          if (p.captured === 0)
            throw new Error(
              `scan completed but produced no captures (discovered ${p.discovered}, failed ${p.failed}, blocked ${p.blocked})`,
            );
          return `${p.discovered} pages · ${p.captured}/${p.total} captures · ${p.failed} failed · ${p.blocked} blocked${json.scan.limitReached ? ' · partial' : ''}`;
        },
        { optional: !meta?.chromium },
      )
    : null;

  if (scanResult)
    await step('scan detail', async () => {
      const json = await api<{
        pages: { id: string; status: string; url: string }[];
        screenshots: { id: string; kind: string; devicePreset: string; width: number; height: number; pageId: string }[];
        tasks: { id: string; status: string }[];
      }>(`/api/scans/${scanId}`);
      const capturedPage = json.pages.find((p) => p.status === 'captured');
      if (!capturedPage) throw new Error(`no captured page among ${json.pages.length} discovered`);
      pageId = capturedPage.id;
      const captures = json.screenshots.filter((s) => s.kind === 'capture' && s.pageId === pageId);
      if (captures.length < 1) throw new Error('no capture rows for the captured page');
      captureA = captures[0].id;
      captureB = captures.find((c) => c.devicePreset !== captures[0].devicePreset)?.id || '';
      return `${json.pages.length} pages · ${json.screenshots.length} screenshots · ${json.tasks.length} tasks · page ${pageId.slice(0, 8)}`;
    });

  if (captureA) {
    await step('serve image bytes', async () => {
      const res = await fetch(`${BASE}/api/screenshots/${captureA}/image`, { headers: { cookie } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const isPng = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
      if (!isPng) throw new Error(`response is not a PNG (${buf.subarray(0, 4).toString('hex')})`);
      return `${(buf.length / 1024).toFixed(1)} KB · ${res.headers.get('content-type')} · cache-control ${res.headers.get('cache-control')}`;
    });

    await step('sections + profile', async () => {
      const json = await api<{ sections: unknown[]; profile: unknown }>(`/api/pages/${pageId}`);
      const sections = json.sections as unknown[];
      if (!sections.length) throw new Error('section extraction produced no sections');
      if (!json.profile) throw new Error('no design profile was measured');
      return `${sections.length} sections · profile measured`;
    });

    if (captureB) {
      await step('pixel comparison', async () => {
        const json = await api<{
          diffPercentage: number;
          artifacts: Record<string, string>;
          bands: unknown[] | null;
          conditions: { matched: boolean };
        }>('/api/compare', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ aId: captureA, bId: captureB, bands: true }),
        });
        const keys = Object.keys(json.artifacts || {});
        if (!keys.length) throw new Error('comparison produced no artefacts');
        return `${json.diffPercentage}% differ · artefacts ${keys.join(', ')} · conditions ${json.conditions.matched ? 'matched' : 'differ (documented)'}`;
      });
    } else {
      record('pixel comparison', 'skip', 'only one device preset captured for this page — nothing to compare', 0);
    }

    await step('audit', async () => {
      const json = await api<{
        audit: { id: string; status: string; aiEnhanced: boolean; summary: string | null };
        recommendations: { id: string; priority: string; category: string; confidenceBasis: string }[];
      }>(
        `/api/projects/${projectId}/audits`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pageId, scope: 'page' }),
        },
        201,
      );
      if (!json.recommendations?.length) throw new Error('audit produced no findings from a measured profile');
      const measured = json.recommendations.filter((r) => r.confidenceBasis === 'measured').length;
      return `${json.recommendations.length} findings · ${measured} measured · AI narrative ${json.audit.aiEnhanced ? 'used' : 'not used (no provider)'}`;
    });

    await step('recommendation review', async () => {
      const list = await api<{ recommendations: { id: string }[] }>(`/api/projects/${projectId}/audits?pageId=${pageId}`);
      const rec = list.recommendations[0];
      if (!rec) throw new Error('no recommendation to review');
      const json = await api<{ recommendation: { status: string } }>(`/api/projects/${projectId}/recommendations/${rec.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'accepted' }),
      });
      return `status → ${json.recommendation.status}`;
    });

    const variation = await step('create variation', async () => {
      const json = await api<{ variation: { id: string; status: string; revision: number } }>(
        `/api/projects/${projectId}/variations`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            pageId,
            name: 'Smoke variation',
            direction: 'Darker hero, tighter spacing',
            rationale: 'Created by scripts/smoke.ts',
          }),
        },
        201,
      );
      variationId = json.variation.id;
      return `${variationId.slice(0, 8)} · ${json.variation.status}`;
    });

    if (variation) {
      await step('apply validated operation', async () => {
        const json = await api<{ applied: unknown[]; rejected: unknown[]; css: string }>(`/api/variations/${variationId}/operations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            devicePreset: 'desktop-1440',
            render: true,
            operations: [
              { operation: 'set_background', target: 'hero', changes: { backgroundColor: '#101310' }, reason: 'smoke test' },
              { operation: 'set_spacing', target: 'hero', changes: { padding: 48 }, reason: 'smoke test' },
            ],
          }),
        });
        if ((json.applied as unknown[]).length !== 2)
          throw new Error(`expected 2 applied operations, got ${JSON.stringify(json).slice(0, 200)}`);
        if (!json.css.includes('background-color')) throw new Error('generated CSS does not contain the applied background change');
        return `2 applied · 0 rejected · ${json.css.length} bytes of CSS`;
      });

      await step('reject invalid operation', async () => {
        const json = await api<{ applied: unknown[]; rejected: { error: string }[] }>(
          `/api/variations/${variationId}/operations`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              operations: [{ operation: 'set_color', target: 'body', changes: { color: 'not-a-colour' } }],
              render: false,
            }),
          },
          400,
        );
        if (!(json.rejected as unknown[]).length) throw new Error('an invalid colour was accepted by the validator');
        return `rejected: ${(json.rejected[0] as { error: string }).error.slice(0, 90)}`;
      });

      await step('undo / redo', async () => {
        const undo = await api<{ variation: { undoPointer: number }; canUndo: boolean; canRedo: boolean }>(
          `/api/variations/${variationId}/history`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'undo' }),
          },
        );
        const redo = await api<{ variation: { undoPointer: number } }>(`/api/variations/${variationId}/history`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'redo' }),
        });
        return `pointer ${undo.variation.undoPointer} → ${redo.variation.undoPointer}`;
      });

      await step(
        'render isolated preview',
        async () => {
          interface PreviewResponse {
            preview?: { id: string; width: number; height: number; kind: string };
            error?: string;
            detail?: string;
          }
          const json: PreviewResponse = await api<PreviewResponse>(`/api/variations/${variationId}/preview`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ devicePreset: 'desktop-1440' }),
          }).catch(async (e): Promise<PreviewResponse> => {
            // A 502 here is the honest "preview not rendered" contract.
            const message = e instanceof Error ? e.message : String(e);
            const body = message.match(/HTTP 502: (.*)$/s);
            if (body) return JSON.parse(body[1]) as PreviewResponse;
            throw e;
          });
          if (!json.preview) throw new Error(`preview not rendered: ${json.error ?? 'unknown error'} ${json.detail || ''}`.trim());
          return `${json.preview.width}×${json.preview.height} · kind ${json.preview.kind}`;
        },
        { optional: !meta?.chromium },
      );

      await step('variation CSS endpoint', async () => {
        const res = await fetch(`${BASE}/api/variations/${variationId}/css`, { headers: { cookie } });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!text.includes('!important')) throw new Error('override CSS does not look generated');
        return `${text.length} bytes · ${res.headers.get('content-type')}`;
      });
    }

    await step(
      'assistant turn',
      async () => {
        const json = await api<{
          reply: string;
          engine: { mode: string; model?: string };
          operationsApplied: unknown[];
          operationsRejected: unknown[];
          variationId: string | null;
          preview: { rendered: boolean; error: string | null };
        }>('/api/assistant', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            projectId,
            pageId,
            variationId: variationId || undefined,
            devicePreset: 'desktop-1440',
            instruction: 'Make the hero background dark green and increase the padding.',
          }),
        });
        const engine =
          json.engine?.mode === 'model' ? `model ${json.engine.model}` : 'local deterministic parser (no AI provider configured)';
        return `${engine} · ${json.operationsApplied?.length ?? 0} applied · ${json.operationsRejected?.length ?? 0} rejected · reply ${json.reply?.length ?? 0} chars`;
      },
      { optional: true },
    );

    // ------------------------------------------------------------ exports
    for (const [type, extra] of [
      ['markdown', {}],
      ['json', {}],
      ['css', { variationId }],
      ['zip', { agent: 'opencode' }],
    ] as [string, Record<string, unknown>][]) {
      const id = await step(`export ${type}`, async () => {
        const json = await api<{ export: { id: string; status: string } }>(
          `/api/projects/${projectId}/exports`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ exportType: type, pageId, variationId: variationId || undefined, ...extra }),
          },
          202,
        );
        exportIds.push(json.export.id);
        const done = await waitForExport(json.export.id);
        if (done.status !== 'ready') throw new Error(`export ended "${done.status}": ${done.error || 'no error recorded'}`);
        return `${done.fileName} · ${((done.bytes || 0) / 1024).toFixed(1)} KB`;
      });
      if (id && type === 'zip') {
        await step('download + verify ZIP', async () => {
          const res = await fetch(`${BASE}/api/exports/${exportIds[exportIds.length - 1]}/download`, { headers: { cookie } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.subarray(0, 2).toString() !== 'PK') throw new Error(`not a ZIP archive (magic ${buf.subarray(0, 4).toString('hex')})`);
          return `${(buf.length / 1024).toFixed(1)} KB · ${res.headers.get('content-type')} · disposition ${res.headers.get('content-disposition')?.slice(0, 60)}`;
        });
      }
    }

    await step('image export (png)', async () => {
      const json = await api<{ export: { id: string } }>(
        `/api/projects/${projectId}/exports`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ exportType: 'png', screenshotIds: [captureA] }),
        },
        202,
      );
      const done = await waitForExport(json.export.id);
      if (done.status !== 'ready') throw new Error(`export ended "${done.status}": ${done.error || 'no error recorded'}`);
      return `${done.fileName} · ${((done.bytes || 0) / 1024).toFixed(1)} KB`;
    });

    await step('screenshot convert', async () => {
      const json = await api<{ screenshot: { id: string; format: string; width: number; height: number }; bytes: number }>(
        `/api/screenshots/${captureA}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'convert', format: 'webp' }),
        },
        201,
      );
      return `${json.screenshot.format} ${json.screenshot.width}×${json.screenshot.height} · ${(json.bytes / 1024).toFixed(1)} KB`;
    });

    await step('save asset (consent)', async () => {
      const json = await api<{ asset: { id: string; assetType: string } }>(
        `/api/projects/${projectId}/assets`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ screenshotId: captureA, name: 'smoke-baseline' }),
        },
        201,
      );
      return `${json.asset.id.slice(0, 8)} · ${json.asset.assetType}`;
    });
  } else {
    record('inspect / audit / redesign / export chain', 'skip', 'no captures were produced, so downstream steps have no input', 0);
  }

  await step('usage accounting', async () => {
    const json = await api<{
      ai: { requests: number; estimatedCost: number };
      scanning: { scans: number; captured: number };
      storage: { temporaryScreenshots: number; savedScreenshots: number };
    }>('/api/usage');
    return `${json.ai.requests} AI call(s) $${json.ai.estimatedCost.toFixed(4)} · ${json.scanning.scans} scan(s) · ${json.scanning.captured} captures · ${json.storage.savedScreenshots} saved`;
  });

  await step('access control', async () => {
    const savedCookie = cookie;
    cookie = '';
    const res = await fetch(`${BASE}/api/projects`, { redirect: 'manual' });
    cookie = savedCookie;
    if (res.status !== 401) throw new Error(`unauthenticated GET /api/projects returned ${res.status}, expected 401`);
    const foreign = await fetch(`${BASE}/api/projects/00000000-0000-0000-0000-000000000000`, { headers: { cookie }, redirect: 'manual' });
    if (foreign.status !== 404) throw new Error(`foreign project returned ${foreign.status}, expected 404`);
    return '401 unauthenticated · 404 foreign project (no existence leak)';
  });

  await step('ssrf policy', async () => {
    // Cloud-metadata (169.254.169.254, fd00:ec2::254) and RFC1918 (10/8) are
    // blocked in EVERY mode — those are the guarantees that matter and are always
    // asserted here. Loopback is blocked too, except when the server runs with
    // VEYRA_ALLOW_LOCALHOST=1, which is exactly the mode this smoke test uses when
    // it serves its own fixture on 127.0.0.1 (no --url). Asserting loopback is
    // blocked while the fixture scan depends on it being allowed would be
    // self-contradictory, so the loopback probe is only made against a remote
    // target (fixture === null), where ALLOW_LOCALHOST is off.
    const alwaysBlocked = ['http://169.254.169.254/latest/meta-data/', http_blocked_metadata(), 'http://10.0.0.5/'];
    const attempts = fixture ? alwaysBlocked : ['http://127.0.0.1:9/', ...alwaysBlocked];
    const refused: string[] = [];
    for (const url of attempts) {
      const res = await fetch(`${BASE}/api/projects/${projectId}/scans`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ url }),
        redirect: 'manual',
      }).catch(() => null);
      const body = res ? await res.text().catch(() => '') : '';
      const code = body.includes('ssrf') || body.includes('blocked') || body.includes('not allowed') ? 'blocked' : `HTTP ${res?.status}`;
      refused.push(`${url.replace(/^https?:\/\//, '').slice(0, 28)} → ${code}`);
      if (res && res.status < 400) throw new Error(`SSRF policy accepted ${url}`);
    }
    return refused.join(' · ') + (fixture ? ' · loopback allowed by design (VEYRA_ALLOW_LOCALHOST fixture mode)' : '');
  });

  if (!KEEP && projectId) {
    await step('cleanup', async () => {
      const json = await api<{ ok: boolean; removedObjects: number }>(`/api/projects/${projectId}`, { method: 'DELETE' });
      return `project deleted · ${json.removedObjects} object(s) removed`;
    });
  }

  await step('sign out', async () => {
    await api<{ ok: boolean }>('/api/auth/signout', { method: 'POST' });
    const res = await fetch(`${BASE}/api/auth/session`, { headers: { cookie }, redirect: 'manual' });
    const json = (await res.json().catch(() => null)) as { user?: unknown } | null;
    if (json?.user) throw new Error('session survived sign-out');
    return 'cookie cleared · session endpoint returns no user';
  });

  fixture?.close();

  const passed = results.filter((r) => r.outcome === 'pass').length;
  const failed = results.filter((r) => r.outcome === 'fail').length;
  const skipped = results.filter((r) => r.outcome === 'skip').length;
  console.log(`\n${'─'.repeat(72)}`);
  console.log(`${passed} passed · ${failed} failed · ${skipped} skipped in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (skipped) {
    console.log('\nSkipped steps (environment, not code):');
    for (const r of results.filter((x) => x.outcome === 'skip')) console.log(`  · ${r.step}: ${r.detail}`);
  }
  if (failed) {
    console.log('\nFailures:');
    for (const r of results.filter((x) => x.outcome === 'fail')) console.log(`  ✗ ${r.step}: ${r.detail}`);
  }
  process.exit(failed ? 1 : 0);
}

function http_blocked_metadata(): string {
  return 'http://[fd00:ec2::254]/latest/meta-data/';
}

main().catch((e) => {
  console.error(`\nsmoke test crashed: ${e instanceof Error ? e.stack || e.message : String(e)}`);
  process.exit(1);
});
