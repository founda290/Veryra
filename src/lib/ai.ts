// AI orchestration: provider-agnostic gateway with capability-based model routing.
//
// Nothing here fabricates results. If no provider/model is configured or every
// eligible provider fails, callers receive an explicit AiUnavailableError and the
// UI reports it. Deterministic analysis (src/lib/analysis.ts) works without AI.
import { createHash } from 'node:crypto';
import { resolvePlan } from './plans';
import { logger } from './logger';
import { getStore, uid, nowIso } from './store';
import { byokProviders } from './byok';

export type AiTask = 'vision' | 'text' | 'structured' | 'specialised';
export type AiCapability = 'text' | 'vision' | 'structured';

export interface AiModelConfig {
  id: string;
  capabilities: AiCapability[];
  maxTokens?: number;
  costPer1kInput?: number;
  costPer1kOutput?: number;
}
export interface AiProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  models: AiModelConfig[];
  timeoutMs?: number;
  maxRetries?: number;
  priority?: number;
  /** True when the key belongs to the calling user (BYOK), not the operator. */
  byok?: boolean;
}

export class AiUnavailableError extends Error {
  constructor(
    public reason: string,
    public detail?: string,
  ) {
    super(`AI unavailable: ${reason}${detail ? ` (${detail})` : ''}`);
    this.name = 'AiUnavailableError';
  }
}

export interface AiRequest {
  task: AiTask;
  system: string;
  user: string;
  images?: { data: Buffer; mediaType: string }[];
  responseSchema?: Record<string, unknown>;
  maxTokens?: number;
  temperature?: number;
  ownerId?: string;
  projectId?: string | null;
  /**
   * Opt in to response caching. Only for deterministic, content-addressed
   * requests (audit narratives) — never for conversational turns, where the
   * same prompt text legitimately needs a fresh answer.
   */
  cache?: boolean;
}

export interface AiResponse {
  providerId: string;
  model: string;
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
  estimatedCost: number;
  finishReason: string | null;
  /** True when served from the response cache: no provider call was made and no usage was recorded. */
  cached?: boolean;
}

// ---- configuration -------------------------------------------------------
function parseProviders(): AiProviderConfig[] {
  const out: AiProviderConfig[] = [];
  const raw = process.env.VEYRA_AI_PROVIDERS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<AiProviderConfig>[];
      for (const p of parsed) {
        if (!p?.id || !p?.baseUrl || !Array.isArray(p.models)) continue;
        const key = p.apiKey && p.apiKey.startsWith('env:') ? process.env[p.apiKey.slice(4)] || '' : p.apiKey || '';
        if (!key) {
          logger.warn('ai', 'provider skipped: API key not present', { provider: p.id });
          continue;
        }
        out.push({
          id: p.id,
          name: p.name || p.id,
          baseUrl: p.baseUrl.replace(/\/$/, ''),
          apiKey: key,
          models: p.models.map((m) => ({ ...m, capabilities: m.capabilities?.length ? m.capabilities : (['text'] as AiCapability[]) })),
          timeoutMs: p.timeoutMs ?? 60000,
          maxRetries: p.maxRetries ?? 2,
          priority: p.priority ?? 100,
        });
      }
    } catch (e) {
      logger.error('ai', 'VEYRA_AI_PROVIDERS is not valid JSON', { error: String(e) });
    }
  }
  // Convenience: a single OpenAI-compatible endpoint (covers Qwen/DashScope,
  // DeepSeek, Zhipu GLM, OpenRouter, Ollama, LM Studio, vLLM, Groq…).
  if (process.env.OPENAI_COMPATIBLE_BASE_URL && process.env.OPENAI_COMPATIBLE_API_KEY && process.env.OPENAI_COMPATIBLE_MODEL) {
    const caps = (process.env.OPENAI_COMPATIBLE_CAPABILITIES || 'text,vision,structured').split(',').map((s) => s.trim()) as AiCapability[];
    out.push({
      id: process.env.OPENAI_COMPATIBLE_PROVIDER_ID || 'openai-compatible',
      name: process.env.OPENAI_COMPATIBLE_PROVIDER_NAME || 'OpenAI-compatible endpoint',
      baseUrl: process.env.OPENAI_COMPATIBLE_BASE_URL.replace(/\/$/, ''),
      apiKey: process.env.OPENAI_COMPATIBLE_API_KEY,
      models: [{ id: process.env.OPENAI_COMPATIBLE_MODEL, capabilities: caps }],
      timeoutMs: Number(process.env.OPENAI_COMPATIBLE_TIMEOUT_MS || 60000),
      maxRetries: 2,
      priority: 50,
    });
  }
  return out.sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

let providersCache: AiProviderConfig[] | null = null;
export function providers(): AiProviderConfig[] {
  if (!providersCache) providersCache = parseProviders();
  return providersCache;
}
export function resetProviderCache() {
  providersCache = null;
}

const REQUIRED: Record<AiTask, AiCapability> = {
  vision: 'vision',
  text: 'text',
  structured: 'structured',
  specialised: 'text',
};

export interface RouteCandidate {
  provider: AiProviderConfig;
  model: AiModelConfig;
}

export function routeModel(task: AiTask, preferredModel?: string, list: AiProviderConfig[] = providers()): RouteCandidate | null {
  const cap = REQUIRED[task];
  const all: RouteCandidate[] = [];
  for (const provider of list) {
    for (const model of provider.models) {
      if (model.capabilities.includes(cap)) all.push({ provider, model });
    }
  }
  if (preferredModel) {
    const exact = all.find((c) => c.model.id === preferredModel || c.provider.id === preferredModel);
    if (exact) return exact;
  }
  return all[0] ?? null;
}

/**
 * Providers available to a specific user: their own BYOK keys first (priority
 * 10), then operator-configured providers. When both configure the same
 * provider id the user's key wins, because it is the more explicit choice.
 * The BYOK read is one store query per AI call — cheap, and it means a newly
 * saved or deleted key takes effect immediately without a process restart.
 */
export async function providersFor(ownerId: string): Promise<AiProviderConfig[]> {
  const env = providers();
  let own: AiProviderConfig[] = [];
  try {
    own = await byokProviders(ownerId);
  } catch (e) {
    // A BYOK outage must not take down operator-configured AI. Logged, not
    // swallowed: the request continues with env providers only.
    logger.warn('ai', 'byok provider resolution failed', { error: String(e).slice(0, 300) });
  }
  const ownIds = new Set(own.map((p) => p.id));
  return [...own, ...env.filter((p) => !ownIds.has(p.id))];
}

export function aiStatus(): {
  configured: boolean;
  providers: { id: string; name: string; models: { id: string; capabilities: AiCapability[] }[]; circuitOpen: boolean }[];
  routing: Record<AiTask, string | null>;
} {
  const list = providers();
  return {
    configured: list.length > 0,
    providers: list.map((p) => ({
      id: p.id,
      name: p.name,
      circuitOpen: isCircuitOpen(p.id),
      models: p.models.map((m) => ({ id: m.id, capabilities: m.capabilities })),
    })),
    routing: {
      vision: routeModel('vision')?.model.id ?? null,
      text: routeModel('text')?.model.id ?? null,
      structured: routeModel('structured')?.model.id ?? null,
      specialised: routeModel('specialised')?.model.id ?? null,
    },
  };
}

// ---- per-user daily token budget -----------------------------------------
// Units are tokens (input + output), the same value recorded in usage_events.
// 0 disables the gate. The limit is read per call and the spend comes from the
// store, so the gate holds across replicas and honours a changed limit without
// a restart — a per-process counter would do neither.
function dailyTokenBudget(): number {
  const raw = process.env.AI_DAILY_TOKEN_BUDGET;
  if (raw !== undefined && raw !== '') return Number(raw);
  // No explicit limit: the active plan decides (self-hosted = uncapped, i.e.
  // the gate is off; managed = 500k tokens/day).
  return resolvePlan().aiDailyTokens;
}

function startOfUtcDay(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
}

export interface AiBudgetStatus {
  limit: number;
  used: number;
  remaining: number;
  exhausted: boolean;
}

export async function aiBudgetStatus(ownerId: string): Promise<AiBudgetStatus> {
  const limit = dailyTokenBudget();
  if (!limit || limit <= 0) {
    return { limit: 0, used: 0, remaining: Number.POSITIVE_INFINITY, exhausted: false };
  }
  const used = await getStore().sumUsageUnits(ownerId, startOfUtcDay());
  return {
    limit,
    used,
    remaining: Math.max(0, limit - used),
    exhausted: used >= limit,
  };
}

// ---- response cache -------------------------------------------------------
// Keyed by a hash of everything that determines the completion: task, prompts,
// image bytes, sampling settings and schema. Only requests that opt in via
// `cache: true` are cached, and a hit is disclosed on the response so a caller
// can never mistake it for a fresh provider call.
const CACHE_MAX_ENTRIES = Number(process.env.AI_CACHE_MAX_ENTRIES || 200);
const CACHE_TTL_MS = Number(process.env.AI_CACHE_TTL_MS || 3_600_000);
const responseCache = new Map<string, { expiresAt: number; res: AiResponse }>();

function cacheKey(req: AiRequest): string | null {
  if (!req.cache) return null;
  const hash = createHash('sha256');
  hash.update(req.task);
  hash.update('\u0000');
  hash.update(req.system);
  hash.update('\u0000');
  hash.update(req.user);
  hash.update('\u0000');
  for (const img of req.images ?? []) hash.update(img.data);
  hash.update('\u0000');
  hash.update(
    JSON.stringify({
      schema: req.responseSchema ?? null,
      maxTokens: req.maxTokens ?? null,
      temperature: req.temperature ?? null,
    }),
  );
  return hash.digest('hex');
}

function cacheGet(key: string): AiResponse | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (Date.now() >= hit.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  // Refresh recency so the oldest entries are the ones evicted first.
  responseCache.delete(key);
  responseCache.set(key, hit);
  return { ...hit.res, cached: true };
}

function cachePut(key: string, res: AiResponse): void {
  responseCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, res: { ...res, cached: false } });
  while (responseCache.size > CACHE_MAX_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    if (oldest === undefined) break;
    responseCache.delete(oldest);
  }
}

export function resetAiCache(): void {
  responseCache.clear();
}

// ---- circuit breaker -----------------------------------------------------
interface BreakerState {
  failures: number;
  openedAt: number;
}
const breakers = new Map<string, BreakerState>();
const BREAKER_THRESHOLD = Number(process.env.AI_BREAKER_THRESHOLD || 3);
const BREAKER_COOLDOWN_MS = Number(process.env.AI_BREAKER_COOLDOWN_MS || 120000);

function isCircuitOpen(providerId: string): boolean {
  const b = breakers.get(providerId);
  if (!b) return false;
  if (b.failures >= BREAKER_THRESHOLD && Date.now() - b.openedAt < BREAKER_COOLDOWN_MS) return true;
  if (Date.now() - b.openedAt >= BREAKER_COOLDOWN_MS) breakers.delete(providerId);
  return false;
}
function recordFailure(providerId: string) {
  const b = breakers.get(providerId) || { failures: 0, openedAt: Date.now() };
  b.failures++;
  b.openedAt = Date.now();
  breakers.set(providerId, b);
}
function recordSuccess(providerId: string) {
  breakers.delete(providerId);
}

// ---- request -------------------------------------------------------------
async function callOpenAiCompatible(c: RouteCandidate, req: AiRequest): Promise<AiResponse> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), c.provider.timeoutMs ?? 60000);
  const messages: Record<string, unknown>[] = [{ role: 'system', content: req.system }];
  if (req.images?.length) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: req.user },
        ...req.images.map((img) => ({
          type: 'image_url',
          image_url: { url: `data:${img.mediaType};base64,${img.data.toString('base64')}` },
        })),
      ],
    });
  } else {
    messages.push({ role: 'user', content: req.user });
  }
  const body: Record<string, unknown> = {
    model: c.model.id,
    messages,
    temperature: req.temperature ?? 0.2,
    max_tokens: req.maxTokens ?? c.model.maxTokens ?? 2048,
  };
  if (req.responseSchema) {
    body.response_format = { type: 'json_schema', json_schema: { name: 'veyra_operation', schema: req.responseSchema, strict: false } };
  }
  try {
    const res = await fetch(`${c.provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${c.provider.apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 500);
      throw new Error(`Provider ${c.provider.id} responded ${res.status}: ${text}`);
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const choice = json.choices?.[0];
    const text = choice?.message?.content ?? '';
    if (!text) throw new Error(`Provider ${c.provider.id} returned an empty completion`);
    const inputTokens = json.usage?.prompt_tokens ?? 0;
    const outputTokens = json.usage?.completion_tokens ?? 0;
    const cost =
      (Math.round((inputTokens / 1000) * (c.model.costPer1kInput ?? 0) + (outputTokens / 1000) * (c.model.costPer1kOutput ?? 0)) * 1e6) /
      1e6;
    recordSuccess(c.provider.id);
    return {
      providerId: c.provider.id,
      model: c.model.id,
      text,
      usage: { inputTokens, outputTokens },
      latencyMs: Date.now() - started,
      estimatedCost: cost,
      finishReason: choice?.finish_reason ?? null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run an AI request with routing, retries, circuit breaking and usage accounting.
 * `allowFallback` controls whether a second configured provider may be tried —
 * fallback is never silent, and never switches to an unapproved paid provider.
 */
export async function runAi(req: AiRequest, opts: { allowFallback?: boolean; preferredModel?: string } = {}): Promise<AiResponse> {
  const key = cacheKey(req);
  if (key) {
    const hit = cacheGet(key);
    if (hit) {
      logger.info('ai', 'cache hit', { task: req.task, tokens: hit.usage.inputTokens + hit.usage.outputTokens });
      return hit;
    }
  }
  const list = req.ownerId ? await providersFor(req.ownerId) : providers();
  if (!list.length) {
    throw new AiUnavailableError(
      'no AI provider configured',
      'Add a provider key in Settings (bring your own key) or set VEYRA_AI_PROVIDERS / OPENAI_COMPATIBLE_* environment variables — see AI-ORCHESTRATION.md',
    );
  }
  const primary = routeModel(req.task, opts.preferredModel, list);
  if (!primary) {
    throw new AiUnavailableError(`no configured model supports task "${req.task}"`, `Required capability: ${REQUIRED[req.task]}`);
  }
  // The daily token budget protects the operator's spend. A call served by the
  // user's own key costs the operator nothing, so the gate applies only when
  // the primary candidate is operator-configured.
  if (req.ownerId && !primary.provider.byok) {
    const budget = await aiBudgetStatus(req.ownerId);
    if (budget.exhausted) {
      throw new AiUnavailableError(
        'daily token budget exhausted',
        `Owner used ${budget.used} of ${budget.limit} daily tokens. The limit is set by AI_DAILY_TOKEN_BUDGET and resets at 00:00 UTC.`,
      );
    }
  }
  const candidates: RouteCandidate[] = [primary];
  if (opts.allowFallback !== false) {
    const cap = REQUIRED[req.task];
    for (const provider of list) {
      if (provider.id === primary.provider.id) continue;
      const m = provider.models.find((x) => x.capabilities.includes(cap));
      if (m) candidates.push({ provider, model: m });
    }
  }
  const errors: string[] = [];
  for (const c of candidates) {
    if (isCircuitOpen(c.provider.id)) {
      errors.push(`${c.provider.id}: circuit open after repeated failures`);
      continue;
    }
    for (let attempt = 1; attempt <= (c.provider.maxRetries ?? 2); attempt++) {
      try {
        const res = await callOpenAiCompatible(c, req);
        if (key) cachePut(key, res);
        if (req.ownerId) {
          await getStore().addUsage({
            id: uid(),
            ownerId: req.ownerId,
            projectId: req.projectId ?? null,
            operation: req.task,
            provider: res.providerId,
            model: res.model,
            units: res.usage.inputTokens + res.usage.outputTokens,
            estimatedCost: res.estimatedCost,
            createdAt: nowIso(),
          });
        }
        logger.info('ai', 'completion', {
          provider: res.providerId,
          model: res.model,
          task: req.task,
          latencyMs: res.latencyMs,
          tokens: res.usage.inputTokens + res.usage.outputTokens,
        });
        return res;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`${c.provider.id}/${c.model.id} attempt ${attempt}: ${msg}`);
        logger.warn('ai', 'provider call failed', { provider: c.provider.id, model: c.model.id, attempt, error: msg.slice(0, 300) });
        if (attempt < (c.provider.maxRetries ?? 2)) await new Promise((r) => setTimeout(r, 500 * attempt));
        else recordFailure(c.provider.id);
      }
    }
  }
  throw new AiUnavailableError('all eligible providers failed', errors.join(' | ').slice(0, 900));
}

// ---- structured output ---------------------------------------------------
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.search(/[[{]/);
  if (start < 0) throw new Error('No JSON object found in model output');
  const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'));
  if (end < start) throw new Error('Unterminated JSON in model output');
  return JSON.parse(candidate.slice(start, end + 1));
}

export async function runStructured<T>(req: AiRequest): Promise<{ data: T; raw: AiResponse }> {
  const raw = await runAi({ ...req, responseSchema: req.responseSchema });
  return { data: extractJson(raw.text) as T, raw };
}

export function isAiUnavailable(e: unknown): boolean {
  return e instanceof AiUnavailableError;
}
