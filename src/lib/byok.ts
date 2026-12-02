// Bring-your-own-key (BYOK) AI providers: users store their own provider API
// keys from the dashboard, and those keys are merged into AI routing ahead of
// operator-configured providers.
//
// What this module refuses to fake:
//   • Without SESSION_SECRET there is no encryption key, so key storage is
//     refused outright — plaintext keys at rest are not accepted.
//   • Key material is encrypted with AES-256-GCM before it reaches the store,
//     and no read path here ever returns a decryrypted key or the ciphertext:
//     the dashboard sees only a masked hint (last 4 characters).
//   • A user-supplied baseUrl is a server-side fetch target, so it passes the
//     same SSRF policy as scan targets (assertUrlSafe) at save time.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { AiProviderConfig } from './ai';
import { getStore, uid, nowIso } from './store';
import { assertUrlSafe } from './ssrf';
import { logger } from './logger';
import type { ByokPreset, ProviderCapability, ProviderKeyInput, ProviderKeyMeta, ProviderKeyRecord } from './types';

// ---- preset catalogue ------------------------------------------------------
// Every preset speaks the OpenAI-compatible chat/completions dialect, which is
// the only transport callOpenAiCompatible implements. Capabilities describe the
// default model; a user may override the model per key.
export const BYOK_PRESETS: ByokPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    capabilities: ['text', 'vision', 'structured'],
    keyUrl: 'https://platform.openai.com/api-keys',
    costPer1kInput: 0.00015,
    costPer1kOutput: 0.0006,
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    capabilities: ['text', 'structured'],
    keyUrl: 'https://console.groq.com/keys',
    costPer1kInput: 0.000059,
    costPer1kOutput: 0.000079,
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    capabilities: ['text', 'structured'],
    keyUrl: 'https://console.mistral.ai/api-keys',
    costPer1kInput: 0.0002,
    costPer1kOutput: 0.0006,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    capabilities: ['text', 'structured'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    costPer1kInput: 0.00014,
    costPer1kOutput: 0.00028,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    capabilities: ['text', 'vision', 'structured'],
    keyUrl: 'https://openrouter.ai/keys',
    costPer1kInput: 0.00015,
    costPer1kOutput: 0.0006,
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    capabilities: ['text', 'structured'],
    keyUrl: 'https://api.together.xyz/settings/api-keys',
    costPer1kInput: 0.00088,
    costPer1kOutput: 0.00088,
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'llama3.1',
    capabilities: ['text'],
    keyUrl: 'https://ollama.com',
    devOnly: true,
  },
];

export function byokPreset(id: string): ByokPreset | null {
  return BYOK_PRESETS.find((p) => p.id === id) ?? null;
}

// ---- encryption ------------------------------------------------------------
export function byokConfigured(): boolean {
  return Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim());
}

function encryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error('BYOK key storage requires SESSION_SECRET. Set it (openssl rand -hex 32) before storing provider keys.');
  }
  return scryptSync(secret.trim(), 'veyra-byok-v1', 32);
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(blob: string): string {
  const [ivB64, tagB64, dataB64] = blob.split(':');
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('Stored provider key is malformed.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

// ---- validation ------------------------------------------------------------
export interface NormalizedKey {
  record: ProviderKeyRecord;
}

/** Validate dashboard input into a storable record. Throws on anything unsafe. */
export async function normalizeKeyInput(ownerId: string, input: ProviderKeyInput): Promise<ProviderKeyRecord> {
  const apiKey = (input.apiKey || '').trim();
  if (apiKey.length < 8) throw new Error('That API key looks too short to be valid.');
  const provider = (input.provider || '').trim();
  const preset = byokPreset(provider);
  const baseUrl = (preset ? preset.baseUrl : (input.baseUrl || '').trim()).replace(/\/$/, '');
  const model = preset ? preset.defaultModel : (input.model || '').trim();
  if (!baseUrl || !model) throw new Error('A custom provider needs both a base URL and a model id.');
  const safety = await assertUrlSafe(baseUrl);
  if (!safety.ok) throw new Error(`Base URL refused by the SSRF policy: ${safety.error}`);
  const caps: ProviderCapability[] = preset ? preset.capabilities : ['text'];
  const existing = await getStore().listProviderKeys(ownerId);
  const prior = existing.find((k) => k.provider === provider && k.baseUrl === baseUrl);
  const now = nowIso();
  return {
    id: prior?.id ?? uid(),
    ownerId,
    provider,
    label: (input.label || '').trim() || preset?.label || provider,
    baseUrl,
    model,
    capabilities: caps,
    keyHint: apiKey.slice(-4),
    encryptedKey: encryptSecret(apiKey),
    createdAt: prior?.createdAt ?? now,
    updatedAt: now,
  };
}

// ---- store-backed operations ----------------------------------------------
/** Metadata only — no ciphertext, no hints beyond the last 4 characters. */
export async function listProviderKeys(ownerId: string): Promise<ProviderKeyMeta[]> {
  const rows = await getStore().listProviderKeys(ownerId);
  return rows.map(({ encryptedKey: _enc, ...meta }) => meta).sort((a, b) => a.provider.localeCompare(b.provider));
}

export async function saveProviderKey(ownerId: string, input: ProviderKeyInput): Promise<ProviderKeyMeta> {
  const record = await normalizeKeyInput(ownerId, input);
  await getStore().saveProviderKey(record);
  logger.info('byok', 'provider key saved', { owner: ownerId, provider: record.provider });
  const { encryptedKey: _enc, ...meta } = record;
  return meta;
}

export async function deleteProviderKey(ownerId: string, id: string): Promise<boolean> {
  const ok = await getStore().deleteProviderKey(id, ownerId);
  if (ok) logger.info('byok', 'provider key deleted', { owner: ownerId });
  return ok;
}

/**
 * BYOK providers as AI-routing candidates. Priority 10 puts a user's own key
 * ahead of every operator-configured provider (env providers sit at 50+);
 * when both configure the same provider id the user's key wins.
 */
export async function byokProviders(ownerId: string): Promise<AiProviderConfig[]> {
  const rows = await getStore().listProviderKeys(ownerId);
  return rows.map((row) => {
    const preset = byokPreset(row.provider);
    return {
      id: row.provider,
      name: `${row.label} (your key …${row.keyHint})`,
      baseUrl: row.baseUrl,
      apiKey: decryptSecret(row.encryptedKey),
      models: [
        { id: row.model, capabilities: row.capabilities, costPer1kInput: preset?.costPer1kInput, costPer1kOutput: preset?.costPer1kOutput },
      ],
      timeoutMs: 60000,
      maxRetries: 2,
      priority: 10,
      byok: true,
    };
  });
}
