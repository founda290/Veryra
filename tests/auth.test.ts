import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import {
  createLocalSession,
  verifyLocalSession,
  verifyLocalPassword,
  localUserEmail,
  localAuthAllowed,
  supabaseAuthConfigured,
  SESSION_COOKIE,
  LOCAL_USER_ID,
} from '@/lib/auth';

const ORIGINAL = { ...process.env };

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.SESSION_SECRET;
  delete process.env.VEYRA_ALLOW_LOCAL_AUTH;
  delete process.env.LOCAL_USER_PASSWORD;
  delete process.env.LOCAL_USER_EMAIL;
});

afterEach(() => {
  process.env = { ...ORIGINAL };
});

describe('mode selection', () => {
  it('reports Supabase as unconfigured when its env vars are absent', () => {
    expect(supabaseAuthConfigured()).toBe(false);
  });

  it('reports Supabase as configured when url + anon key are present', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    expect(supabaseAuthConfigured()).toBe(true);
    // Two authentication paths at once would be ambiguous: local mode stands down.
    expect(localAuthAllowed()).toBe(false);
  });

  it('allows local mode in development without extra flags', () => {
    vi.stubEnv('NODE_ENV', 'development');
    try {
      expect(localAuthAllowed()).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses local mode in production unless explicitly enabled', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(localAuthAllowed()).toBe(false);
      process.env.VEYRA_ALLOW_LOCAL_AUTH = '1';
      expect(localAuthAllowed()).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('local session tokens', () => {
  it('round-trips an email into a SessionUser with the documented local identity', () => {
    const token = createLocalSession('dev@veyra.local');
    const user = verifyLocalSession(token);
    expect(user).not.toBeNull();
    expect(user?.email).toBe('dev@veyra.local');
    expect(user?.id).toBe(LOCAL_USER_ID);
    expect(user?.mode).toBe('local');
    expect(user?.displayName).toBe('dev');
  });

  it('requires SESSION_SECRET in production rather than falling back silently', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      delete process.env.SESSION_SECRET;
      expect(() => createLocalSession('dev@veyra.local')).toThrow(/SESSION_SECRET/);
      process.env.SESSION_SECRET = 'a-real-secret';
      expect(verifyLocalSession(createLocalSession('dev@veyra.local'))?.email).toBe('dev@veyra.local');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('produces a two-part signed token, not a plaintext payload', () => {
    const token = createLocalSession('dev@veyra.local');
    expect(token.split('.')).toHaveLength(2);
    expect(token).not.toContain('veyra.local"');
    const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
    expect(payload.email).toBe('dev@veyra.local');
    expect(payload.exp).toBeGreaterThan(Date.now());
  });

  it('rejects a tampered payload', () => {
    const token = createLocalSession('dev@veyra.local');
    const [payload, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ email: 'admin@veyra.local', iat: Date.now(), exp: Date.now() + 1e9 })).toString(
      'base64url',
    );
    expect(verifyLocalSession(`${forged}.${sig}`)).toBeNull();
    expect(verifyLocalSession(`${payload}.AAAA${sig.slice(4)}`)).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    process.env.SESSION_SECRET = 'secret-one';
    const token = createLocalSession('dev@veyra.local');
    process.env.SESSION_SECRET = 'secret-two';
    expect(verifyLocalSession(token)).toBeNull();
  });

  it('rejects malformed, empty and expired tokens', () => {
    expect(verifyLocalSession(undefined)).toBeNull();
    expect(verifyLocalSession('')).toBeNull();
    expect(verifyLocalSession('garbage')).toBeNull();
    expect(verifyLocalSession('a.b.c')).toBeNull();
    const payload = Buffer.from(JSON.stringify({ email: 'dev@veyra.local', iat: Date.now() - 1e9, exp: Date.now() - 1000 })).toString(
      'base64url',
    );
    const sig = createLocalSession('dev@veyra.local').split('.')[1];
    expect(verifyLocalSession(`${payload}.${sig}`)).toBeNull();
  });

  it('exposes the cookie name used by middleware and route handlers', () => {
    expect(SESSION_COOKIE).toBe('veyra_session');
  });
});

describe('local password', () => {
  it('accepts the configured password and rejects everything else', () => {
    expect(verifyLocalPassword('veyra-local-dev')).toBe(true);
    expect(verifyLocalPassword('wrong')).toBe(false);
    expect(verifyLocalPassword('')).toBe(false);
    expect(verifyLocalPassword('veyra-local-dev ')).toBe(false);
  });

  it('follows LOCAL_USER_PASSWORD when set', () => {
    process.env.LOCAL_USER_PASSWORD = 'a-custom-secret';
    expect(verifyLocalPassword('a-custom-secret')).toBe(true);
    expect(verifyLocalPassword('veyra-local-dev')).toBe(false);
  });

  it('does not leak the password through equality timing on length differences', () => {
    // sha256 digests are fixed length, so timingSafeEqual never throws here.
    expect(() => verifyLocalPassword('x'.repeat(4096))).not.toThrow();
  });
});

describe('local identity defaults', () => {
  it('documents the default development identity', () => {
    expect(localUserEmail()).toBe('dev@veyra.local');
    process.env.LOCAL_USER_EMAIL = 'someone@example.com';
    expect(localUserEmail()).toBe('someone@example.com');
  });
});
