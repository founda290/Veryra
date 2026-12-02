/**
 * Browser-worker auto-dispatch: config resolution, the HTTP call shape,
 * cooldown suppression and best-effort failure behaviour. Fetch is stubbed, so
 * the suite runs offline; no real dispatch is ever attempted from a test run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ENV = [
  'GITHUB_WORKER_TOKEN',
  'GITHUB_WORKER_REPO',
  'GITHUB_WORKER_REF',
  'GITHUB_WORKER_WORKFLOW',
  'GITHUB_WORKER_COOLDOWN_MS',
  'VERCEL_GIT_REPO_OWNER',
  'VERCEL_GIT_REPO_SLUG',
];

beforeEach(() => {
  for (const k of ENV) delete process.env[k];
});

afterEach(async () => {
  for (const k of ENV) delete process.env[k];
  vi.unstubAllGlobals();
  const mod = await import('@/lib/worker-dispatch');
  mod.resetWorkerDispatch();
});

function info() {
  return import('@/lib/worker-dispatch').then((m) => m.workerDispatchInfo());
}

describe('workerDispatchInfo', () => {
  it('is unconfigured without a token', async () => {
    const i = await info();
    expect(i.configured).toBe(false);
    expect(i.detail).toContain('GITHUB_WORKER_TOKEN');
  });

  it('is configured with a token and an explicit repo', async () => {
    process.env.GITHUB_WORKER_TOKEN = 'gh-token';
    process.env.GITHUB_WORKER_REPO = 'founda290/Veryra';
    const i = await info();
    expect(i.configured).toBe(true);
    expect(i.repo).toBe('founda290/Veryra');
    expect(i.ref).toBe('main');
    expect(i.workflow).toBe('worker.yml');
  });

  it('falls back to the Vercel deployment repository', async () => {
    process.env.GITHUB_WORKER_TOKEN = 'gh-token';
    process.env.VERCEL_GIT_REPO_OWNER = 'founda290';
    process.env.VERCEL_GIT_REPO_SLUG = 'Veryra';
    const i = await info();
    expect(i.configured).toBe(true);
    expect(i.repo).toBe('founda290/Veryra');
  });

  it('is unconfigured when only the repo is known', async () => {
    process.env.GITHUB_WORKER_REPO = 'founda290/Veryra';
    const i = await info();
    expect(i.configured).toBe(false);
  });
});

describe('dispatchBrowserWorker', () => {
  it('does not call fetch when unconfigured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { dispatchBrowserWorker } = await import('@/lib/worker-dispatch');
    const result = await dispatchBrowserWorker('test');
    expect(result).toEqual({ dispatched: false, reason: 'not-configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts a workflow_dispatch with the configured repo, ref and bearer token', async () => {
    process.env.GITHUB_WORKER_TOKEN = 'gh-secret-token';
    process.env.GITHUB_WORKER_REPO = 'founda290/Veryra';
    process.env.GITHUB_WORKER_REF = 'main';
    type FetchCall = { url: string; method?: string; headers: Record<string, string>; body: string };
    const calls: FetchCall[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const headerBag = new Headers(init?.headers);
      calls.push({
        url: String(url),
        method: init?.method,
        headers: Object.fromEntries(headerBag.entries()),
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { dispatchBrowserWorker } = await import('@/lib/worker-dispatch');
    const result = await dispatchBrowserWorker('test-enqueue');
    expect(result).toEqual({ dispatched: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = calls[0];
    expect(call.url).toBe('https://api.github.com/repos/founda290/Veryra/actions/workflows/worker.yml/dispatches');
    expect(call.method).toBe('POST');
    expect(call.headers.authorization).toBe('Bearer gh-secret-token');
    expect(JSON.parse(call.body)).toEqual({ ref: 'main', inputs: {} });
  });

  it('suppresses a second dispatch inside the cooldown window', async () => {
    process.env.GITHUB_WORKER_TOKEN = 'gh-token';
    process.env.GITHUB_WORKER_REPO = 'founda290/Veryra';
    process.env.GITHUB_WORKER_COOLDOWN_MS = '60000';
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { dispatchBrowserWorker } = await import('@/lib/worker-dispatch');
    expect((await dispatchBrowserWorker('first')).dispatched).toBe(true);
    const second = await dispatchBrowserWorker('second');
    expect(second).toEqual({ dispatched: false, reason: 'cooldown' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never throws: an HTTP or network failure resolves with reason error', async () => {
    process.env.GITHUB_WORKER_TOKEN = 'gh-token';
    process.env.GITHUB_WORKER_REPO = 'founda290/Veryra';
    const { dispatchBrowserWorker, resetWorkerDispatch } = await import('@/lib/worker-dispatch');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 403 })),
    );
    const http = await dispatchBrowserWorker('http-failure');
    expect(http.dispatched).toBe(false);
    if (!http.dispatched) expect(http.reason).toBe('error');
    resetWorkerDispatch();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network unreachable');
      }),
    );
    const network = await dispatchBrowserWorker('network-failure');
    expect(network.dispatched).toBe(false);
    if (!network.dispatched) expect(network.reason).toBe('error');
  });
});
