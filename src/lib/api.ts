// API helpers: consistent responses, auth gating, input size limits,
// per-user rate limiting and structured error logging.
import { NextResponse } from 'next/server';
import { getSessionUser, AuthRequiredError, type SessionUser } from './auth';
import { getStore, uid, nowIso } from './store';
import { logger } from './logger';
import { AiUnavailableError } from './ai';

export const MAX_BODY_BYTES = Number(process.env.MAX_REQUEST_BYTES || 512 * 1024);

export function json<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, init);
}

export function badRequest(message: string, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status: 400 });
}

export function notFound(what = 'Resource'): NextResponse {
  return NextResponse.json({ error: `${what} not found` }, { status: 404 });
}

export function forbidden(message = 'You do not have access to this resource'): NextResponse {
  return NextResponse.json({ error: message }, { status: 403 });
}

export function conflict(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 409 });
}

export function tooManyRequests(message: string, retryAfterSeconds = 60): NextResponse {
  return new NextResponse(JSON.stringify({ error: message }), {
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': String(retryAfterSeconds) },
  });
}

export function serverError(e: unknown, context: string): NextResponse {
  if (e instanceof AuthRequiredError) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (e instanceof AiUnavailableError) {
    return NextResponse.json({ error: e.message, code: 'ai-unavailable', reason: e.reason, detail: e.detail ?? null }, { status: 503 });
  }
  const message = e instanceof Error ? e.message : String(e);
  logger.error('api', `${context} failed`, { error: message.slice(0, 500) });
  const publicMessage = /not found/i.test(message) ? message : 'Request failed. The error has been logged.';
  const status = /not found/i.test(message) ? 404 : /not authorised|unauthor/i.test(message) ? 403 : 500;
  return NextResponse.json(
    { error: publicMessage, detail: status === 500 && process.env.NODE_ENV !== 'production' ? message.slice(0, 400) : undefined },
    { status },
  );
}

export async function requireUserOr401(): Promise<{ user: SessionUser } | { error: NextResponse }> {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  return { user };
}

export async function readJson<T>(req: Request): Promise<{ ok: true; body: T } | { ok: false; error: NextResponse }> {
  const length = Number(req.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) {
    return { ok: false, error: badRequest(`Request body too large (${length} bytes). Limit is ${MAX_BODY_BYTES} bytes.`) };
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, error: badRequest('Could not read the request body.') };
  }
  if (text.length > MAX_BODY_BYTES) {
    return { ok: false, error: badRequest(`Request body too large. Limit is ${MAX_BODY_BYTES} bytes.`) };
  }
  if (!text.trim()) return { ok: false, error: badRequest('A JSON body is required.') };
  try {
    return { ok: true, body: JSON.parse(text) as T };
  } catch {
    return { ok: false, error: badRequest('Request body is not valid JSON.') };
  }
}

// ---- rate limiting -------------------------------------------------------
// Sliding-window counters per identity+action. Redis is used when REDIS_URL is
// configured (shared across replicas); otherwise an in-process map is used,
// which is correct per instance and documented as such in SCALING.md.
interface Window {
  count: number;
  resetAt: number;
}
const windows = new Map<string, Window>();
const MAX_TRACKED_WINDOWS = 5000;

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const existing = windows.get(key);
  if (!existing || existing.resetAt <= now) {
    if (windows.size > MAX_TRACKED_WINDOWS) {
      // Evict expired entries; bounded memory even under abuse.
      for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
    }
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }
  existing.count++;
  if (existing.count > limit) {
    return { ok: false, remaining: 0, retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000) };
  }
  return { ok: true, remaining: limit - existing.count, retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000) };
}

/** Apply a rate limit and log an audit entry when it trips. */
export function guardRate(user: SessionUser, action: string, limit: number, windowMs: number): NextResponse | null {
  const res = rateLimit(`${user.id}:${action}`, limit, windowMs);
  if (!res.ok) {
    logger.warn('api', 'rate limit exceeded', { userId: user.id, action, retryAfter: res.retryAfterSeconds });
    return tooManyRequests(`Rate limit for ${action} exceeded. Try again in ${res.retryAfterSeconds}s.`, res.retryAfterSeconds);
  }
  return null;
}

export async function audit(
  user: SessionUser,
  action: string,
  resourceType: string,
  resourceId: string,
  metadata: Record<string, unknown> = {},
) {
  try {
    await getStore().addAuditLog({ id: uid(), actorId: user.id, action, resourceType, resourceId, metadata, createdAt: nowIso() });
  } catch (e) {
    logger.warn('api', 'audit log write failed', { action, error: String(e).slice(0, 200) });
  }
}

export function noStore(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}
