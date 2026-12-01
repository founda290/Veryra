/**
 * Content-Security-Policy construction (next.config.mjs → buildCsp).
 *
 * This exists because of a real failure: with `connect-src 'self'`, the browser
 * blocked every call the Supabase auth client makes, so sign-in and sign-up died
 * with a bare network error and the login form looked broken. The fix must allow
 * exactly the configured Supabase origin and nothing more — a wildcard would
 * reopen the hole the policy was written to close, and staying closed when the
 * value is absent or malformed is what keeps an unconfigured deployment honest.
 */
import { describe, expect, it } from 'vitest';
import { buildCsp } from '../next.config.mjs';

const SUPABASE = 'https://pczlchgagtyijadpbzqt.supabase.co';

/** Split a policy into { directive: value } for readable assertions. */
function directives(csp: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...rest] = trimmed.split(/\s+/);
    out[name] = rest.join(' ');
  }
  return out;
}

describe('CSP connect-src and the Supabase auth origin', () => {
  it('allows the configured Supabase origin alongside self', () => {
    const d = directives(buildCsp({ NEXT_PUBLIC_SUPABASE_URL: SUPABASE }));
    expect(d['connect-src']).toBe(`'self' ${SUPABASE}`);
  });

  it('allows only the origin, never the path or a wildcard', () => {
    const d = directives(buildCsp({ NEXT_PUBLIC_SUPABASE_URL: `${SUPABASE}/auth/v1` }));
    expect(d['connect-src']).toBe(`'self' ${SUPABASE}`);
    expect(d['connect-src']).not.toContain('*');
    expect(d['connect-src']).not.toContain('/auth');
  });

  it('stays closed when Supabase is not configured', () => {
    const d = directives(buildCsp({}));
    expect(d['connect-src']).toBe("'self'");
  });

  it('stays closed on a malformed URL rather than opening everything', () => {
    for (const bad of ['not a url', '://broken', 'supabase.co']) {
      const d = directives(buildCsp({ NEXT_PUBLIC_SUPABASE_URL: bad }));
      expect(d['connect-src'], `malformed value ${bad} must not widen connect-src`).toBe("'self'");
    }
  });

  it('never widens any other fetch directive for Supabase', () => {
    const d = directives(buildCsp({ NEXT_PUBLIC_SUPABASE_URL: SUPABASE }));
    expect(d['default-src']).toBe("'self'");
    expect(d['form-action']).toBe("'self'");
    expect(d['base-uri']).toBe("'self'");
    expect(d['object-src']).toBe("'none'");
    // Artefacts are proxied through our own API, so the Supabase origin must not
    // leak into img-src.
    expect(d['img-src']).not.toContain('supabase');
  });
});

describe('CSP script-src and the pre-paint theme bootstrap', () => {
  it("keeps script-src 'self' — no unsafe-inline", () => {
    // public/theme-init.js is an external same-origin file specifically so this
    // stays true; an inline bootstrap would be blocked by this policy.
    const d = directives(buildCsp({}));
    expect(d['script-src']).toBe("'self'");
    expect(d['script-src']).not.toContain('unsafe-inline');
  });
});

describe('CSP framing', () => {
  it('locks framing in production', () => {
    const d = directives(buildCsp({}, { production: true }));
    expect(d['frame-ancestors']).toBe("'self'");
  });

  it('relaxes framing only outside production, for preview iframes', () => {
    const d = directives(buildCsp({}, { production: false }));
    expect(d['frame-ancestors']).toBe('*');
  });

  it('derives production from NODE_ENV when not stated', () => {
    expect(directives(buildCsp({ NODE_ENV: 'production' }))['frame-ancestors']).toBe("'self'");
    expect(directives(buildCsp({ NODE_ENV: 'development' }))['frame-ancestors']).toBe('*');
  });
});

describe('CSP baseline directives', () => {
  it('keeps the hardening that was already in place', () => {
    const csp = buildCsp({ NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NODE_ENV: 'production' });
    expect(csp).toContain('upgrade-insecure-requests');
    expect(directives(csp)['style-src']).toBe("'self' 'unsafe-inline'");
    expect(directives(csp)['font-src']).toBe("'self' data:");
  });

  it('emits a parseable policy with no empty directives', () => {
    for (const part of buildCsp({}).split(';')) {
      expect(part.trim().length, `empty directive in policy`).toBeGreaterThan(0);
    }
  });
});
