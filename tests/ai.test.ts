/**
 * AI budget gate and response cache.
 *
 * The provider endpoint is a stubbed global `fetch`, so no network is touched:
 * what is proven is the orchestration contract — that an exhausted budget
 * refuses before any provider call, that only cache-opted requests are cached,
 * and that a cache hit is disclosed and records no usage.
 */
import { afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { UsageEvent } from '@/lib/types';

let tmpDir = '';
let uid: () => string;

function providerReply(text: string) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-ai-'));
  process.env.VEYRA_DATA_FILE = path.join(tmpDir, 'veyra.json');
  process.env.VEYRA_STORAGE_DIR = path.join(tmpDir, 'storage');
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.AI_DAILY_TOKEN_BUDGET = '0';
  process.env.OPENAI_COMPATIBLE_BASE_URL = 'http://veyra-stub.invalid/v1';
  process.env.OPENAI_COMPATIBLE_API_KEY = 'test-key';
  process.env.OPENAI_COMPATIBLE_MODEL = 'test-model';
  const store = await import('@/lib/store');
  store.resetStore();
  uid = store.uid;
  const ai = await import('@/lib/ai');
  ai.resetProviderCache();
  ai.resetAiCache();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  delete process.env.VEYRA_DATA_FILE;
  delete process.env.VEYRA_STORAGE_DIR;
  delete process.env.AI_DAILY_TOKEN_BUDGET;
  delete process.env.OPENAI_COMPATIBLE_BASE_URL;
  delete process.env.OPENAI_COMPATIBLE_API_KEY;
  delete process.env.OPENAI_COMPATIBLE_MODEL;
});

afterAll(async () => {
  const { resetStore } = await import('@/lib/store');
  resetStore();
});

async function seedUsage(ownerId: string, units: number, ageMs = 0) {
  const store = await import('@/lib/store');
  const s = store.getStore();
  const event: UsageEvent = {
    id: uid(),
    ownerId,
    projectId: null,
    operation: 'text',
    provider: 'stub',
    model: 'test-model',
    units,
    estimatedCost: 0,
    createdAt: new Date(Date.now() - ageMs).toISOString(),
  };
  await s.addUsage(event);
}

describe('per-user daily token budget', () => {
  it('reports the remaining budget from usage events recorded today', async () => {
    await seedUsage('owner-a', 400);
    await seedUsage('owner-a', 250, 26 * 60 * 60 * 1000); // yesterday — outside the window
    await seedUsage('owner-b', 999); // another owner — never counted
    const { aiBudgetStatus } = await import('@/lib/ai');
    process.env.AI_DAILY_TOKEN_BUDGET = '1000';
    const status = await aiBudgetStatus('owner-a');
    expect(status.limit).toBe(1000);
    expect(status.used).toBe(400);
    expect(status.remaining).toBe(600);
    expect(status.exhausted).toBe(false);
  });

  it('refuses a request before any provider call when the budget is spent', async () => {
    await seedUsage('owner-a', 1000);
    process.env.AI_DAILY_TOKEN_BUDGET = '1000';
    const fetchMock = vi.fn(() => Promise.resolve(providerReply('should never be reached')));
    vi.stubGlobal('fetch', fetchMock);
    const { runAi, AiUnavailableError } = await import('@/lib/ai');
    await expect(runAi({ task: 'text', system: 's', user: 'u', ownerId: 'owner-a' })).rejects.toMatchObject({
      name: 'AiUnavailableError',
      reason: 'daily token budget exhausted',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(AiUnavailableError).toBeDefined();
  });

  it('does not gate when the budget is disabled', async () => {
    await seedUsage('owner-a', 10_000_000);
    process.env.AI_DAILY_TOKEN_BUDGET = '0';
    const fetchMock = vi.fn(() => Promise.resolve(providerReply('ok')));
    vi.stubGlobal('fetch', fetchMock);
    const { runAi } = await import('@/lib/ai');
    const res = await runAi({ task: 'text', system: 's', user: 'u', ownerId: 'owner-a' });
    expect(res.text).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('AI response cache', () => {
  it('serves an identical opt-in request from the cache and records no second usage', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(providerReply('narrative')));
    vi.stubGlobal('fetch', fetchMock);
    const ai = await import('@/lib/ai');
    const store = await import('@/lib/store');
    const req = { task: 'text' as const, system: 's', user: 'u', ownerId: 'owner-a', cache: true };
    const first = await ai.runAi(req);
    const second = await ai.runAi(req);
    expect(first.cached ?? false).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.text).toBe('narrative');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const usage = await store.getStore().listUsage('owner-a');
    expect(usage).toHaveLength(1);
  });

  it('does not cache requests that did not opt in', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(providerReply('fresh')));
    vi.stubGlobal('fetch', fetchMock);
    const ai = await import('@/lib/ai');
    const req = { task: 'text' as const, system: 's', user: 'u', ownerId: 'owner-a' };
    await ai.runAi(req);
    const second = await ai.runAi(req);
    expect(second.cached ?? false).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('distinguishes requests by prompt, images and sampling settings', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(providerReply('x')));
    vi.stubGlobal('fetch', fetchMock);
    const ai = await import('@/lib/ai');
    const base = { task: 'text' as const, system: 's', ownerId: 'owner-a', cache: true };
    await ai.runAi({ ...base, user: 'prompt one' });
    await ai.runAi({ ...base, user: 'prompt two' });
    await ai.runAi({ ...base, user: 'prompt one', temperature: 0.9 });
    await ai.runAi({ ...base, user: 'prompt one', images: [{ data: Buffer.from('img'), mediaType: 'image/png' }] });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    // And the original still hits.
    await ai.runAi({ ...base, user: 'prompt one' });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
