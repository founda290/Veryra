/**
 * BYOK provider keys: encryption, validation, both store backends' key methods
 * and the AI-routing merge. The store tests run on the file backend — the same
 * contract is exercised against live Postgres by the schema in
 * supabase/migrations/0004_provider_keys.sql and the live suites in CI.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const saved: Record<string, string | undefined> = {};
function setEnv(name: string, value: string | undefined) {
  if (!(name in saved)) saved[name] = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

let tmpDir = '';
beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-byok-'));
  setEnv('VEYRA_DATA_FILE', path.join(tmpDir, 'veyra.json'));
  setEnv('SESSION_SECRET', 'test-secret-for-byok-0123456789abcdef');
  setEnv('NEXT_PUBLIC_SUPABASE_URL', undefined);
  setEnv('SUPABASE_SERVICE_ROLE_KEY', undefined);
  setEnv('VEYRA_AI_PROVIDERS', undefined);
  setEnv('OPENAI_COMPATIBLE_BASE_URL', undefined);
  setEnv('OPENAI_COMPATIBLE_API_KEY', undefined);
  setEnv('OPENAI_COMPATIBLE_MODEL', undefined);
  const { resetStore } = await import('@/lib/store');
  resetStore();
});

describe('BYOK encryption', () => {
  it('round-trips a secret', async () => {
    const { encryptSecret, decryptSecret } = await import('@/lib/byok');
    const blob = encryptSecret('sk-groq-test-key-1234567890');
    expect(blob).not.toContain('sk-groq-test-key');
    expect(blob.split(':')).toHaveLength(3);
    expect(decryptSecret(blob)).toBe('sk-groq-test-key-1234567890');
  });

  it('refuses a tampered ciphertext (auth tag)', async () => {
    const { encryptSecret, decryptSecret } = await import('@/lib/byok');
    const blob = encryptSecret('sk-some-key-abcdef');
    const [iv, tag, data] = blob.split(':');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 0xff;
    expect(() => decryptSecret(`${iv}:${tag}:${flipped.toString('base64')}`)).toThrow();
  });

  it('refuses to store keys without SESSION_SECRET', async () => {
    setEnv('SESSION_SECRET', undefined);
    const { encryptSecret, byokConfigured } = await import('@/lib/byok');
    expect(byokConfigured()).toBe(false);
    expect(() => encryptSecret('sk-key')).toThrow(/SESSION_SECRET/);
  });
});

describe('BYOK presets', () => {
  it('are unique and OpenAI-compatible by construction', async () => {
    const { BYOK_PRESETS } = await import('@/lib/byok');
    const ids = BYOK_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of BYOK_PRESETS) {
      expect(p.defaultModel.length).toBeGreaterThan(0);
      expect(p.capabilities.length).toBeGreaterThan(0);
      expect(p.baseUrl.startsWith('https://') || p.baseUrl.startsWith('http://127.0.0.1')).toBe(true);
    }
  });
});

describe('BYOK validation', () => {
  it('fills preset base URL, model and capabilities, and keeps only a hint', async () => {
    const { normalizeKeyInput } = await import('@/lib/byok');
    const rec = await normalizeKeyInput('owner-1', { provider: 'groq', apiKey: 'gsk_abcdefgh12345678' });
    expect(rec.baseUrl).toBe('https://api.groq.com/openai/v1');
    expect(rec.model).toBe('llama-3.3-70b-versatile');
    expect(rec.label).toBe('Groq');
    expect(rec.capabilities).toContain('text');
    expect(rec.keyHint).toBe('5678');
    expect(rec.encryptedKey).not.toContain('gsk_abcdefgh');
  });

  it('rejects a too-short key', async () => {
    const { normalizeKeyInput } = await import('@/lib/byok');
    await expect(normalizeKeyInput('owner-1', { provider: 'groq', apiKey: 'short' })).rejects.toThrow(/too short/);
  });

  it('requires base URL and model for a custom provider', async () => {
    const { normalizeKeyInput } = await import('@/lib/byok');
    await expect(normalizeKeyInput('owner-1', { provider: 'custom', apiKey: 'sk-long-enough-key' })).rejects.toThrow(
      /base URL and a model/i,
    );
  });

  it('refuses a base URL that violates the SSRF policy', async () => {
    const { normalizeKeyInput } = await import('@/lib/byok');
    await expect(
      normalizeKeyInput('owner-1', { provider: 'custom', apiKey: 'sk-long-enough-key', baseUrl: 'http://169.254.169.254/v1', model: 'm' }),
    ).rejects.toThrow(/SSRF|blocked/i);
    await expect(
      normalizeKeyInput('owner-1', {
        provider: 'custom',
        apiKey: 'sk-long-enough-key',
        baseUrl: 'http://metadata.google.internal/v1',
        model: 'm',
      }),
    ).rejects.toThrow(/SSRF|blocked/i);
  });
});

describe('BYOK store contract (file backend)', () => {
  it('saves, lists scoped, and deletes with ownership enforced', async () => {
    const { getStore } = await import('@/lib/store');
    const store = getStore();
    await store.saveProviderKey({
      id: 'k1',
      ownerId: 'owner-1',
      provider: 'openai',
      label: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      capabilities: ['text', 'vision', 'structured'],
      keyHint: 'abcd',
      encryptedKey: 'iv:tag:data',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    await store.saveProviderKey({
      id: 'k2',
      ownerId: 'owner-2',
      provider: 'groq',
      label: 'Groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
      capabilities: ['text'],
      keyHint: 'efgh',
      encryptedKey: 'iv:tag:data2',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });

    const mine = await store.listProviderKeys('owner-1');
    expect(mine).toHaveLength(1);
    expect(mine[0].provider).toBe('openai');

    expect(await store.deleteProviderKey('k2', 'owner-1')).toBe(false);
    expect(await store.deleteProviderKey('k2', 'owner-2')).toBe(true);
    expect(await store.listProviderKeys('owner-2')).toHaveLength(0);

    // Re-saving the same (owner, provider, baseUrl) replaces, not duplicates.
    await store.saveProviderKey({
      id: 'k1',
      ownerId: 'owner-1',
      provider: 'openai',
      label: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      capabilities: ['text'],
      keyHint: 'zzzz',
      encryptedKey: 'iv:tag:new',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
    });
    expect(await store.listProviderKeys('owner-1')).toHaveLength(1);
    expect((await store.listProviderKeys('owner-1'))[0].encryptedKey).toBe('iv:tag:new');
  });
});

describe('BYOK AI routing merge', () => {
  it('puts the user key first, decrypts it, and drops the env provider with the same id', async () => {
    setEnv('OPENAI_COMPATIBLE_BASE_URL', 'https://operator.example.com/v1');
    setEnv('OPENAI_COMPATIBLE_API_KEY', 'sk-operator-key');
    setEnv('OPENAI_COMPATIBLE_MODEL', 'operator-model');
    const { resetProviderCache } = await import('@/lib/ai');
    const { saveProviderKey } = await import('@/lib/byok');
    resetProviderCache();
    await saveProviderKey('owner-9', { provider: 'openai', apiKey: 'sk-user-personal-key-9876' });

    const { providersFor } = await import('@/lib/ai');
    const list = await providersFor('owner-9');
    expect(list[0].id).toBe('openai');
    expect(list[0].byok).toBe(true);
    expect(list[0].apiKey).toBe('sk-user-personal-key-9876');
    expect(list.filter((p) => p.id === 'openai')).toHaveLength(1);

    // A user with no keys still sees the operator provider.
    const other = await providersFor('owner-8');
    expect(other.map((p) => p.id)).toEqual(['openai-compatible']);
    expect(other[0].byok).toBeUndefined();
  });

  it('never exposes key material through the metadata listing', async () => {
    const { saveProviderKey, listProviderKeys } = await import('@/lib/byok');
    await saveProviderKey('owner-7', { provider: 'deepseek', apiKey: 'sk-deepseek-secret-4321' });
    const metas = await listProviderKeys('owner-7');
    expect(metas).toHaveLength(1);
    const json = JSON.stringify(metas);
    expect(json).not.toContain('sk-deepseek-secret-4321');
    expect(json).not.toContain('encryptedKey');
    expect(metas[0].keyHint).toBe('4321');
  });
});
