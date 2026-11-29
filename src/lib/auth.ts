// Authentication and session resolution.
//
// Production: Supabase Auth (email/password with verification and recovery,
// Google when configured), sessions held in HttpOnly cookies by @supabase/ssr.
// Development without Supabase credentials: a single-identity local mode with an
// HMAC-signed cookie and a password from the environment. It is real
// authentication for one documented identity — not a bypass — and it is refused
// when NODE_ENV=production unless VEYRA_ALLOW_LOCAL_AUTH=1.
import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { supabaseServer, supabaseEnv } from './supabase/server';

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  mode: 'supabase' | 'local';
}

export const SESSION_COOKIE = 'veyra_session';
export const LOCAL_USER_ID = '11111111-1111-4111-8111-111111111111';

export function supabaseAuthConfigured(): boolean {
  return supabaseEnv().configured;
}

export function localAuthAllowed(): boolean {
  if (supabaseAuthConfigured()) return false;
  if (process.env.NODE_ENV === 'production') return process.env.VEYRA_ALLOW_LOCAL_AUTH === '1';
  return true;
}

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production');
  }
  return s || 'veyra-development-only-secret';
}

function sign(payload: string): string {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function createLocalSession(email: string): string {
  const payload = Buffer.from(JSON.stringify({ email, iat: Date.now(), exp: Date.now() + 7 * 24 * 3600_000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifyLocalSession(token: string | undefined): SessionUser | null {
  if (!token) return null;
  try {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const expected = sign(payload);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { email: string; exp: number };
    if (!data.email || data.exp < Date.now()) return null;
    return { id: LOCAL_USER_ID, email: data.email, displayName: data.email.split('@')[0], mode: 'local' };
  } catch {
    return null;
  }
}

export function verifyLocalPassword(password: string): boolean {
  const expected = process.env.LOCAL_USER_PASSWORD || 'veyra-local-dev';
  const a = crypto.createHash('sha256').update(String(password)).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function localUserEmail(): string {
  return process.env.LOCAL_USER_EMAIL || 'dev@veyra.local';
}

/** Resolve the authenticated identity server-side. Never trusts client input. */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (supabaseAuthConfigured()) {
    try {
      const supabase = await supabaseServer();
      if (supabase) {
        const { data } = await supabase.auth.getUser();
        if (data.user) {
          const email = data.user.email || '';
          const name =
            (data.user.user_metadata?.full_name as string) || (data.user.user_metadata?.name as string) || email.split('@')[0] || 'User';
          return { id: data.user.id, email, displayName: name, mode: 'supabase' };
        }
      }
    } catch {
      return null;
    }
    return null;
  }
  if (!localAuthAllowed()) return null;
  const store = await cookies();
  return verifyLocalSession(store.get(SESSION_COOKIE)?.value);
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AuthRequiredError();
  return user;
}

export class AuthRequiredError extends Error {
  constructor() {
    super('Authentication required');
    this.name = 'AuthRequiredError';
  }
}
