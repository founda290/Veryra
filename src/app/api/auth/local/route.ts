import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  createLocalSession,
  verifyLocalPassword,
  localAuthAllowed,
  localUserEmail,
  SESSION_COOKIE,
  supabaseAuthConfigured,
} from '@/lib/auth';
import { badRequest, forbidden, guardRate, json, readJson, serverError, tooManyRequests } from '@/lib/api';
import { getStore, uid, nowIso } from '@/lib/store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Body {
  email?: string;
  password?: string;
  mode?: 'signin' | 'signup';
}

/**
 * Local single-identity authentication (development, or production only with
 * VEYRA_ALLOW_LOCAL_AUTH=1). Refuses to run when Supabase Auth is configured —
 * there is exactly one authentication path per deployment.
 */
export async function POST(request: Request) {
  try {
    if (supabaseAuthConfigured()) {
      return forbidden('Supabase Auth is configured on this deployment. Use the Supabase sign-in flow.');
    }
    if (!localAuthAllowed()) {
      return forbidden('Local authentication is disabled. Configure Supabase credentials, or set VEYRA_ALLOW_LOCAL_AUTH=1 explicitly.');
    }

    const parsed = await readJson<Body>(request);
    if (!parsed.ok) return parsed.error;

    const email = (parsed.body.email || '').trim().toLowerCase();
    const password = parsed.body.password || '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return badRequest('A valid email address is required.');
    if (!password) return badRequest('A password is required.');

    const limiter = guardRate({ id: `local-auth:${email}`, email, displayName: email, mode: 'local' }, 'local-auth', 8, 60_000);
    if (limiter) return limiter;

    if (!verifyLocalPassword(password)) {
      logger.warn('auth', 'local sign-in rejected: bad password', { email });
      // Deliberately generic — do not reveal which factor failed.
      return NextResponse.json({ error: 'Invalid credentials for this deployment.' }, { status: 401 });
    }

    const configuredEmail = localUserEmail();
    if (email !== configuredEmail) {
      logger.warn('auth', 'local sign-in rejected: identity mismatch', { attempted: email, configured: configuredEmail });
      return NextResponse.json(
        {
          error: `Local mode authenticates a single documented identity (${configuredEmail}). Configure Supabase for multi-user authentication.`,
        },
        { status: 403 },
      );
    }

    const token = createLocalSession(email);
    const store = await cookies();
    store.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 7 * 24 * 3600,
    });

    await getStore().addAuditLog({
      id: uid(),
      actorId: 'local-user',
      action: 'auth.local_signin',
      resourceType: 'session',
      resourceId: email,
      metadata: { mode: parsed.body.mode || 'signin' },
      createdAt: nowIso(),
    });
    logger.info('auth', 'local sign-in succeeded', { email });
    return json({ ok: true, mode: 'local', email, next: '/dashboard' });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return tooManyRequests('Too many attempts.', 60);
    return serverError(e, 'local sign-in');
  }
}
