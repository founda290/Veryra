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
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCsp } from '../src/lib/csp.mjs';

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

describe('CSP script nonce — the difference between a painted page and a working one', () => {
  const NONCE = 'w9F3PUFeKjYjB2JU+3OjAw==';

  it("adds the nonce to script-src while keeping 'self' for our own bundles", () => {
    expect(directives(buildCsp({}, { nonce: NONCE }))['script-src']).toBe(`'self' 'nonce-${NONCE}'`);
  });

  it("never reaches for 'unsafe-inline' or 'unsafe-eval' to admit inline scripts", () => {
    const d = directives(buildCsp({}, { nonce: NONCE }));
    expect(d['script-src']).not.toContain('unsafe-inline');
    expect(d['script-src']).not.toContain('unsafe-eval');
  });

  it("keeps 'strict-dynamic' out: it would make the browser ignore 'self' and block /theme-init.js and every bundle", () => {
    expect(directives(buildCsp({}, { nonce: NONCE }))['script-src']).not.toContain('strict-dynamic');
  });

  it('places the nonce in script-src and nowhere else', () => {
    const csp = buildCsp({ NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NODE_ENV: 'production' }, { nonce: NONCE });
    const carriers = Object.entries(directives(csp))
      .filter(([, value]) => value.includes(NONCE))
      .map(([name]) => name);
    expect(carriers).toEqual(['script-src']);
  });

  it('emits no nonce source when none is supplied, so an API policy cannot be mistaken for a document policy', () => {
    expect(directives(buildCsp({}))['script-src']).toBe("'self'");
  });
});

describe('the invariant the nonce depends on', () => {
  it('renders document routes per request rather than prerendering them', () => {
    // A nonce can only be stamped onto a document rendered *for that request*.
    // A prerendered route ships HTML baked at build time, so its inline flight-data
    // scripts carry no nonce, the browser blocks them, React never bootstraps and
    // every control on the page is dead — while the page still paints correctly and
    // still answers HTTP 200. No unit test, build warning or API probe can see it;
    // only a real browser can. Asserting the segment config here is what stops the
    // app from silently going inert again the day someone re-enables static output.
    const layout = readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8');
    expect(layout, 'src/app/layout.tsx lost its route segment config').toContain("export const dynamic = 'force-dynamic'");
  });
});
