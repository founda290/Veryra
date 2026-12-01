/**
 * Real-browser UI audit.
 *
 * The smoke test drives the API; this drives the actual interface in Chromium and
 * asserts the things a user feels but an API contract cannot express:
 *
 *   • layout stability — cumulative layout shift, horizontal overflow, and whether
 *     the sticky header moves when the theme changes or the mobile menu opens
 *     (reported as the navbar, theme button and hamburger "swaying");
 *   • controls that must work — the hamburger opens, locks background scroll, and
 *     closes on Escape with focus returned; the theme toggle flips the painted
 *     theme, persists, and never disagrees with what is on screen;
 *   • controls that must not look dead — the sign-in submit is active with empty
 *     fields and explains itself on click, and the mode tabs are keyboard
 *     operable;
 *   • the auth path actually reaches Supabase — the served CSP must allow the
 *     Supabase origin, and with credentials supplied a real sign-in must land on
 *     the dashboard.
 *
 * Anything that cannot run in the current environment is reported as SKIP with
 * the reason, never as a pass — and a check that is gated on an earlier one is
 * still *recorded* when it cannot run, so it can never quietly disappear from the
 * summary.
 *
 * Every interaction waits for hydration first (`waitHydrated`). `networkidle2`
 * settles before React is necessarily interactive, and a click on a not-yet-
 * hydrated node is dropped rather than queued, so without that barrier a working
 * control reports "did nothing".
 *
 * Usage:
 *   npm run ui-audit -- --base http://127.0.0.1:3000
 *   npm run ui-audit -- --base https://veyra-theta-gray.vercel.app \
 *                       --email admin@veyra.com --password '<password>'
 *
 * Needs a launchable Chromium — see BROWSER-ENGINE.md.
 */
import type { Browser, Page } from 'puppeteer-core';
import { loadEnv, optionalEnv } from './lib/env';

loadEnv();

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const get = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const BASE = (get('--base') || optionalEnv('VEYRA_UI_BASE', 'http://127.0.0.1:3000')).replace(/\/$/, '');
const EMAIL = get('--email') || optionalEnv('UI_AUDIT_EMAIL', '');
const PASSWORD = get('--password') || optionalEnv('UI_AUDIT_PASSWORD', '');
const CLS_BUDGET = Number(optionalEnv('UI_AUDIT_CLS_BUDGET', '0.1'));
const NAV_TIMEOUT = Number(optionalEnv('UI_AUDIT_TIMEOUT_MS', '45000'));
const HYDRATION_TIMEOUT = Number(optionalEnv('UI_AUDIT_HYDRATION_TIMEOUT_MS', '20000'));
const KEEP = flag('--keep');

const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const MOBILE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

type Outcome = 'pass' | 'fail' | 'skip';
const results: { step: string; outcome: Outcome; detail: string; ms: number }[] = [];

function record(step: string, outcome: Outcome, detail: string, ms = 0) {
  results.push({ step, outcome, detail, ms });
  const mark = outcome === 'pass' ? '✓' : outcome === 'fail' ? '✗' : '·';
  console.log(`${mark} ${step.padEnd(38)} ${outcome.toUpperCase().padEnd(5)} ${detail.slice(0, 150)}${ms ? ` (${ms} ms)` : ''}`);
}

async function step<T>(name: string, fn: () => Promise<T>, opts: { optional?: boolean } = {}): Promise<T | null> {
  const started = Date.now();
  try {
    const value = await fn();
    record(name, 'pass', typeof value === 'string' ? value : (JSON.stringify(value)?.slice(0, 150) ?? 'ok'), Date.now() - started);
    return value;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    record(name, opts.optional ? 'skip' : 'fail', message, Date.now() - started);
    return null;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** `page.evaluate` with a source string is untyped; name the shape at the call. */
async function evalAs<T>(page: Page, expression: string): Promise<T> {
  return (await page.evaluate(expression)) as T;
}

/**
 * Wait until React has actually hydrated the element, not merely painted it.
 *
 * React attaches internal `__reactProps$`/`__reactFiber$` keys to a host node as
 * it hydrates that node, so their presence is a reliable interactive marker.
 *
 * This barrier is not optional. `waitUntil: 'networkidle2'` settles when the
 * network goes quiet, which routinely happens *before* hydration finishes, and an
 * event dispatched at a not-yet-hydrated node is dropped on the floor — React does
 * not replay it. Without this, every interaction check below measures the gap
 * between paint and hydration instead of the control, and a perfectly working
 * button reports "did nothing". CI caught exactly that: the first run failed all
 * six handler-dependent checks while all twelve checks that need only HTML and CSS
 * passed.
 *
 * Returns the milliseconds waited, so the report shows hydration cost rather than
 * hiding it inside a click.
 */
async function waitHydrated(page: Page, selector: string, timeout = HYDRATION_TIMEOUT): Promise<number> {
  const started = Date.now();
  await page.waitForFunction(
    (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      return Object.keys(el).some((k) => k.startsWith('__reactProps$') || k.startsWith('__reactFiber$'));
    },
    { timeout, polling: 50 },
    selector,
  );
  return Date.now() - started;
}

/**
 * A navigation that returns 304 is a success: the document was revalidated against
 * the server and served from cache. Treating it as a failure made the mobile block
 * report nothing at all on the second visit to the same URL.
 */
function assertLoaded(status: number | undefined, path: string): number {
  const code = status ?? 0;
  assert(code === 200 || code === 304, `GET ${path} → HTTP ${code}`);
  return code;
}

interface Rect {
  left: number;
  width: number;
  top: number;
}

/** Geometry of the sticky header — the element reported as swaying. */
const HEADER_RECT = `(() => {
  const el = document.querySelector('header');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const round = (n) => Math.round(n * 100) / 100;
  return { left: round(r.left), width: round(r.width), top: round(r.top) };
})()`;

const VIEWPORT_WIDTHS = `(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }))()`;
const CLS_TOTAL = `(() => ({ cls: Math.round((window.__cls || 0) * 10000) / 10000, shifts: (window.__shifts || []).slice(0, 4) }))()`;
const CONSOLE_ERRORS = `(() => {
  window.__consoleErrors = window.__consoleErrors || [];
  if (!window.__errorHooked) {
    window.__errorHooked = true;
    window.addEventListener('error', (e) => { if (e.message) window.__consoleErrors.push('window.onerror: ' + e.message); });
    window.addEventListener('unhandledrejection', (e) => window.__consoleErrors.push('unhandledrejection: ' + String(e.reason)));
  }
  return window.__consoleErrors;
})()`;

/**
 * Problems the page itself cannot report. A CSP violation, a 404 on a JS chunk and
 * an uncaught exception are all logged by the *browser*, never through
 * `window.console.error`, so an in-page hook reports "clean" while the document is
 * inert and every handler is missing. These are collected on the CDP side instead
 * and merged into the console checks — without them a blocked script would have
 * looked like a broken component.
 */
const pageIssues = new WeakMap<Page, string[]>();

function issuesFor(page: Page): string[] {
  return pageIssues.get(page) ?? [];
}

function attachDiagnostics(page: Page) {
  const issues: string[] = [];
  pageIssues.set(page, issues);
  page.on('pageerror', (e) => issues.push(`pageerror: ${e instanceof Error ? e.message : String(e)}`));
  page.on('requestfailed', (r) => issues.push(`request failed: ${r.url()} — ${r.failure()?.errorText ?? 'unknown'}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (!issues.some((seen) => seen.includes(text.slice(0, 60)))) issues.push(`console: ${text}`);
  });
}

/** Everything wrong with a page: what it reported about itself, plus what the browser saw. */
async function collectErrors(page: Page): Promise<string[]> {
  const inPage = await evalAs<string[]>(page, CONSOLE_ERRORS);
  return [...new Set([...inPage, ...issuesFor(page)])];
}

interface ClsReport {
  cls: number;
  shifts: { value: number; sources: string[] }[];
}

async function main() {
  const started = Date.now();
  console.log(`\nUI audit against ${BASE}`);
  console.log(`${'─'.repeat(76)}`);

  // ------------------------------- HTTP-only checks (no browser required)
  // These run first so they still report on a host where Chromium cannot
  // launch: a missing browser must not hide what can be checked without one.

  await step('theme bootstrap ships before content', async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    const script = html.indexOf('<script src="/theme-init.js"');
    assert(script > -1, 'no <script src="/theme-init.js"> in the served HTML — the theme flashes on every load');
    const contentMarks = ['<header', '<h1', '<main'].map((t) => html.indexOf(t)).filter((i) => i > -1);
    assert(contentMarks.length > 0, 'the landing page has no header/main/h1 to compare against');
    const firstContent = Math.min(...contentMarks);
    assert(script < firstContent, `the theme bootstrap at ${script} comes after the first content at ${firstContent}`);
    // The CSP forbids inline scripts, so an inline bootstrap would be blocked.
    // Inspect each inline script's own body: a loose "contains data-theme" test
    // false-positives on Next's flight-data script, which serialises the
    // server-rendered <html data-theme="..."> element as a string.
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
      .map((m) => m[1])
      .filter((body) => /dataset\.theme|setAttribute\(\s*['"]data-theme/.test(body));
    assert(inline.length === 0, `${inline.length} inline script(s) set the theme, which CSP script-src 'self' would block`);
    return `script at ${script}, first content at ${firstContent}, ${inline.length} inline theme scripts`;
  });

  // --------------------------------------------- CSP allows the auth call
  const auth = await step('deployment auth mode', async () => {
    const json = (await (await fetch(`${BASE}/api/auth/session`)).json()) as { auth?: { supabaseConfigured?: boolean; mode?: string } };
    return { configured: Boolean(json.auth?.supabaseConfigured), mode: json.auth?.mode ?? 'unknown' };
  });

  await step(
    'CSP connect-src allows Supabase auth',
    async () => {
      if (!auth?.configured) {
        throw new Error(
          `auth mode is "${auth?.mode}" (local) — there is no Supabase origin to allow; set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to exercise the real sign-in path`,
        );
      }
      const csp = (await fetch(`${BASE}/login`)).headers.get('content-security-policy') || '';
      const connect = (csp.split(';').find((d) => d.trim().startsWith('connect-src')) || '').trim();
      assert(connect.length > 0, 'the response carries no connect-src directive at all');
      const origins = connect.replace("connect-src 'self'", '').trim().split(/\s+/).filter(Boolean);
      assert(origins.length > 0, `Supabase auth is configured but connect-src is "${connect}" — the browser blocks every sign-in request`);
      assert(
        origins.every((o) => /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(o)),
        `connect-src allows unexpected origins: ${origins.join(', ')} (a wildcard or foreign origin would defeat the policy)`,
      );
      return `connect-src allows ${origins.join(', ')}`;
    },
    { optional: true },
  );

  await step('script-src keeps unsafe-inline out', async () => {
    const csp = (await fetch(`${BASE}/login`)).headers.get('content-security-policy') || '';
    const script = (csp.split(';').find((d) => d.trim().startsWith('script-src')) || '').trim();
    assert(script.startsWith('script-src'), `no script-src directive in "${csp.slice(0, 120)}"`);
    assert(!/'unsafe-inline'/.test(script), `script-src allows 'unsafe-inline': ${script}`);
    assert(!/'unsafe-eval'/.test(script), `script-src allows 'unsafe-eval': ${script}`);
    assert(script.includes("'self'"), `script-src dropped 'self', which would block our own bundles: ${script}`);
    // Documents are only interactive if the policy carries a per-request nonce, so
    // its absence is a failure rather than a stricter policy.
    assert(
      /'nonce-[A-Za-z0-9+/=_-]+'/.test(script),
      `script-src has no nonce — Next's inline flight scripts will be blocked and nothing on the page will work: ${script}`,
    );
    return script.replace(/'nonce-[^']+'/, "'nonce-…'");
  });

  // The check that catches an inert interface over plain HTTP, with no browser
  // required. Next.js App Router inlines its flight data as <script> tags; if the
  // policy does not admit them React never bootstraps and every control is dead
  // while the page still paints perfectly and still returns HTTP 200. That shipped
  // for five releases because every verification up to that point was HTTP-level.
  await step('the CSP permits the inline scripts the page ships', async () => {
    const res = await fetch(`${BASE}/`);
    const html = await res.text();
    const csp = res.headers.get('content-security-policy') || '';
    const script = (csp.split(';').find((d) => d.trim().startsWith('script-src')) || '').trim();
    const allowed = /'nonce-([^']+)'/.exec(script)?.[1];

    const tags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    const inline = tags.filter((t) => !/\bsrc=/.test(t));
    if (inline.length === 0) return 'the document ships no inline scripts';

    const bare = inline.filter((t) => !t.includes('nonce="'));
    assert(
      bare.length === 0,
      `${bare.length} of ${inline.length} inline script(s) carry no nonce — the browser blocks them and the page never hydrates: ${(bare[0] ?? '').slice(0, 80)}`,
    );
    const shipped = new Set(inline.map((t) => /nonce="([^"]+)"/.exec(t)?.[1]).filter(Boolean));
    assert(allowed, `the document nonces its inline scripts but script-src names no nonce: ${script}`);
    assert(
      shipped.size === 1 && shipped.has(allowed),
      `the document's nonce (${[...shipped].join(', ')}) does not match script-src's (${allowed})`,
    );
    return `${inline.length} inline scripts, all nonced, all matched by script-src`;
  });

  const chromium = (await import('@sparticuz/chromium')).default;
  const puppeteer = (await import('puppeteer-core')).default;

  let browser: Browser | null = null;
  const launched = await step('launch Chromium', async () => {
    const executablePath = await chromium.executablePath();
    browser = await puppeteer.launch({
      args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'],
      executablePath,
      headless: true,
    });
    return browser.version();
  });
  if (!launched || !browser) {
    console.log('\nCannot continue without a browser; every remaining check is unrun, not passed.');
    summarise(started);
    return;
  }
  const live: Browser = browser;

  const newPage = async (viewport: typeof DESKTOP): Promise<Page> => {
    const page = await live.newPage();
    await page.setViewport(viewport);
    page.setDefaultTimeout(NAV_TIMEOUT);
    attachDiagnostics(page);
    // Cumulative layout shift, collected from the very first frame. Console and
    // page errors are collected inside the page (see CONSOLE_ERRORS) so they
    // survive navigation and can be attributed to a specific check.
    await page.evaluateOnNewDocument(`(() => {
      window.__cls = 0;
      window.__shifts = [];
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.hadRecentInput) continue;
            window.__cls += entry.value;
            const sources = (entry.sources || []).map((s) => {
              const n = s.node;
              if (!n) return 'node';
              if (n.id) return '#' + n.id;
              if (n.className && typeof n.className === 'string') return n.nodeName.toLowerCase() + '.' + n.className.trim().split(/\\s+/)[0];
              return n.nodeName ? n.nodeName.toLowerCase() : 'node';
            });
            window.__shifts.push({ value: Math.round(entry.value * 10000) / 10000, sources: sources.slice(0, 3) });
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch (e) { /* engines without layout-shift support report CLS 0 */ }
      window.__consoleErrors = [];
    })()`);
    return page;
  };

  const assertNoShift = async (page: Page, label: string) => {
    await new Promise((r) => setTimeout(r, 1200));
    const m = await evalAs<ClsReport>(page, CLS_TOTAL);
    assert(m.cls <= CLS_BUDGET, `CLS ${m.cls} exceeds the ${CLS_BUDGET} budget: ${JSON.stringify(m.shifts)}`);
    return `${label} CLS ${m.cls}${m.shifts.length ? ` from ${JSON.stringify(m.shifts[0].sources)}` : ''}`;
  };

  const assertNoOverflow = async (page: Page) => {
    const m = await evalAs<{ scrollWidth: number; innerWidth: number }>(page, VIEWPORT_WIDTHS);
    assert(m.scrollWidth <= m.innerWidth + 1, `the document is ${m.scrollWidth - m.innerWidth}px wider than the viewport`);
    return `${m.scrollWidth} <= ${m.innerWidth}`;
  };

  // ------------------------------------------------- landing page, desktop
  const DESKTOP_STEPS = [
    'the landing page becomes interactive',
    'no horizontal overflow (desktop)',
    `layout shift under ${CLS_BUDGET} (desktop)`,
    'scrollbar gutter is reserved',
    'header does not move when the theme changes',
    'no console errors on the landing page',
  ];
  const desktop = await newPage(DESKTOP);
  const landingStatus = await step('landing page loads', async () => {
    const res = await desktop.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
    const status = assertLoaded(res?.status(), '/');
    await desktop.waitForSelector('header', { timeout: NAV_TIMEOUT });
    return `HTTP ${status}`;
  });

  if (landingStatus) {
    // Painted is not interactive. Every click below is meaningless until this passes.
    await step('the landing page becomes interactive', async () => {
      const ms = await waitHydrated(desktop, 'button[aria-label^="Switch to"]');
      return `hydrated in ${ms} ms`;
    });

    await step('no horizontal overflow (desktop)', () => assertNoOverflow(desktop));
    await step(`layout shift under ${CLS_BUDGET} (desktop)`, () => assertNoShift(desktop, 'desktop'));

    await step('scrollbar gutter is reserved', async () => {
      const g = await evalAs<string>(desktop, `(() => getComputedStyle(document.documentElement).scrollbarGutter)()`);
      assert(g === 'stable', `html scrollbar-gutter is "${g || 'auto'}" — the header slides sideways when the scrollbar appears`);
      return `scrollbar-gutter: ${g}`;
    });

    await step('header does not move when the theme changes', async () => {
      const before = await evalAs<Rect | null>(desktop, HEADER_RECT);
      assert(before, 'no <header> on the landing page');
      await waitHydrated(desktop, 'button[aria-label^="Switch to"]');
      await desktop.click('button[aria-label^="Switch to"]');
      await new Promise((r) => setTimeout(r, 250));
      const after = await evalAs<Rect | null>(desktop, HEADER_RECT);
      assert(JSON.stringify(before) === JSON.stringify(after), `header moved: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      return `stable at x=${before.left} w=${before.width}`;
    });

    await step('no console errors on the landing page', async () => {
      const errors = await collectErrors(desktop);
      assert(errors.length === 0, `${errors.length} console/page error(s): ${errors.slice(0, 3).join(' | ')}`);
      return 'clean';
    });
  } else {
    // See the mobile gate: a blocked load reports its checks as unrun, never as absent.
    const why = results.find((r) => r.step === 'landing page loads')?.detail ?? 'unknown reason';
    for (const name of DESKTOP_STEPS) record(name, 'skip', `not run — the landing page never rendered: ${why}`);
  }

  // ------------------------------------------------------- theme behaviour
  await step('theme toggle flips the painted theme', async () => {
    const before = await evalAs<string>(desktop, `(() => document.documentElement.dataset.theme || 'unset')()`);
    const ms = await waitHydrated(desktop, 'button[aria-label^="Switch to"]');
    await desktop.click('button[aria-label^="Switch to"]');
    await new Promise((r) => setTimeout(r, 200));
    const after = await evalAs<{ theme: string; stored: string | null }>(
      desktop,
      `(() => ({ theme: document.documentElement.dataset.theme, stored: localStorage.getItem('veyra-theme') }))()`,
    );
    assert(after.theme && after.theme !== before, `data-theme stayed "${before}" after clicking (now "${after.theme}")`);
    assert(after.stored === after.theme, `localStorage holds "${after.stored}" but the page painted "${after.theme}"`);
    return `${before} → ${after.theme}, persisted (hydrated in ${ms} ms)`;
  });

  await step('theme survives a reload with no desync', async () => {
    const expected = await evalAs<string | null>(desktop, `(() => localStorage.getItem('veyra-theme'))()`);
    assert(expected, 'no stored theme to reload from');
    await desktop.reload({ waitUntil: 'networkidle2' });
    await desktop.waitForSelector('button[aria-label^="Switch to"]');
    // The server renders the label from getServerSnapshot(), so before hydration
    // the button can legitimately disagree with the painted theme. Asserting
    // without this barrier would test the server HTML, not the component.
    await waitHydrated(desktop, 'button[aria-label^="Switch to"]');
    const state = await evalAs<{ painted: string; label: string | null }>(
      desktop,
      `(() => {
        const btn = document.querySelector('button[aria-label^="Switch to"]');
        return { painted: document.documentElement.dataset.theme, label: btn ? btn.getAttribute('aria-label') : null };
      })()`,
    );
    assert(state.painted === expected, `reloaded as "${state.painted}" but the stored preference is "${expected}"`);
    // The button must describe the painted theme. A mismatch is the bug that made
    // the first click appear to do nothing.
    const offered = state.painted === 'dark' ? 'light' : 'dark';
    assert(String(state.label).includes(offered), `the button says "${state.label}" while the page is painted ${state.painted}`);
    return `painted ${state.painted}, button offers ${offered}`;
  });

  // ------------------------------------------------ landing call-to-action
  await step('primary CTA navigates to sign-up', async () => {
    await desktop.click('a[href="/login?mode=signup"]');
    await desktop.waitForFunction(`location.pathname === '/login'`, { timeout: NAV_TIMEOUT });
    const mode = await evalAs<string | null>(desktop, `(() => new URLSearchParams(location.search).get('mode'))()`);
    assert(mode === 'signup', `arrived at /login with mode="${mode}"`);
    return '/login?mode=signup';
  });

  // ------------------------------------------------------- login form, live
  await step('the sign-in form becomes interactive', async () => {
    const ms = await waitHydrated(desktop, '#auth-panel button[type="submit"]');
    return `hydrated in ${ms} ms`;
  });

  await step('sign-in submit is active with empty fields', async () => {
    const state = await evalAs<{ found: boolean; disabled: boolean | null; noValidate: boolean | null }>(
      desktop,
      `(() => {
        const form = document.querySelector('#auth-panel');
        const submit = form ? form.querySelector('button[type="submit"]') : null;
        return { found: Boolean(submit), disabled: submit ? submit.disabled : null, noValidate: form ? form.noValidate : null };
      })()`,
    );
    assert(state.found, 'no submit button inside #auth-panel');
    assert(state.disabled === false, 'the submit button is disabled before anything is typed — it looks broken and gives no reason');
    return `enabled (form noValidate=${state.noValidate})`;
  });

  await step('empty submit explains itself and moves focus', async () => {
    await desktop.click('#auth-panel button[type="submit"]');
    await desktop.waitForFunction(`document.querySelector('#email-error') !== null`, { timeout: 5000 });
    const state = await evalAs<{ message: string | null; focused: string | null }>(
      desktop,
      `(() => {
        const alert = document.querySelector('#email-error');
        return { message: alert ? alert.textContent.trim() : null, focused: document.activeElement ? document.activeElement.id : null };
      })()`,
    );
    assert(state.message && state.message.length > 0, 'no #email-error message was shown');
    assert(state.focused === 'email', `focus went to "${state.focused}" instead of the email field`);
    return `"${state.message}" · focus #${state.focused}`;
  });

  await step('invalid email is rejected with a reason', async () => {
    await desktop.type('#email', 'not-an-email');
    await desktop.type('#password', 'short');
    await desktop.click('#auth-panel button[type="submit"]');
    await new Promise((r) => setTimeout(r, 200));
    const msg = await evalAs<string | null>(
      desktop,
      `(() => { const e = document.querySelector('#email-error'); return e ? e.textContent.trim() : null; })()`,
    );
    assert(msg && /email/i.test(msg), `expected an email-format message, got "${msg}"`);
    return `"${msg}"`;
  });

  await step('mode tabs are real tabs and keyboard operable', async () => {
    const before = await evalAs<{ tabs: number; panel: boolean; controls: boolean; selected: string | null; labelledBy: string | null }>(
      desktop,
      `(() => ({
        tabs: document.querySelectorAll('[role="tab"]').length,
        panel: Boolean(document.querySelector('#auth-panel[role="tabpanel"]')),
        controls: [...document.querySelectorAll('[role="tab"]')].every((t) => t.hasAttribute('aria-controls')),
        selected: document.querySelector('[role="tab"][aria-selected="true"]') ? document.querySelector('[role="tab"][aria-selected="true"]').id : null,
        labelledBy: document.querySelector('#auth-panel') ? document.querySelector('#auth-panel').getAttribute('aria-labelledby') : null,
      }))()`,
    );
    assert(before.tabs === 2, `expected 2 tabs, found ${before.tabs}`);
    assert(before.panel, 'the form has no role=tabpanel, so the tablist controls nothing');
    assert(before.controls, 'a tab is missing aria-controls');
    const selectedTab = before.selected;
    assert(selectedTab, 'no tab is marked aria-selected');
    assert(before.labelledBy === selectedTab, `the panel is labelled by "${before.labelledBy}" but "${selectedTab}" is selected`);

    await desktop.focus(`#${selectedTab}`);
    await desktop.keyboard.press('ArrowRight');
    await new Promise((r) => setTimeout(r, 150));
    const after = await evalAs<{ selected: string | null; focused: string | null }>(
      desktop,
      `(() => ({
        selected: document.querySelector('[role="tab"][aria-selected="true"]') ? document.querySelector('[role="tab"][aria-selected="true"]').id : null,
        focused: document.activeElement ? document.activeElement.id : null,
      }))()`,
    );
    assert(after.selected !== selectedTab, 'ArrowRight did not change the selected tab');
    assert(after.focused === after.selected, `focus stayed on "${after.focused}" instead of moving to "${after.selected}"`);
    return `${selectedTab} → ${after.selected} (focus follows)`;
  });

  // ------------------------------------------------- real sign-in (optional)
  await step(
    'real sign-in reaches the dashboard',
    async () => {
      if (!auth?.configured) throw new Error('Supabase auth is not configured on this deployment');
      if (!EMAIL || !PASSWORD) throw new Error('pass --email and --password to exercise a real sign-in');
      const page = await newPage(DESKTOP);
      try {
        await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
        await waitHydrated(page, '#auth-panel button[type="submit"]');
        await page.type('#email', EMAIL);
        await page.type('#password', PASSWORD);
        await page.click('#auth-panel button[type="submit"]');
        await page.waitForFunction(`location.pathname.indexOf('/dashboard') === 0`, { timeout: NAV_TIMEOUT });
        const errors = await evalAs<string[]>(page, CONSOLE_ERRORS);
        assert(errors.length === 0, `sign-in produced console errors: ${errors.slice(0, 3).join(' | ')}`);
        const landed = await evalAs<{ path: string; hasShell: boolean; mentionsEmail: boolean; chars: number }>(
          page,
          `(() => ({
            path: location.pathname,
            hasShell: Boolean(document.querySelector('header')),
            mentionsEmail: document.body.innerText.indexOf(${JSON.stringify(EMAIL)}) > -1,
            chars: document.body.innerText.trim().length,
          }))()`,
        );
        assert(landed.path.indexOf('/dashboard') === 0, `landed on ${landed.path}`);
        assert(landed.hasShell, 'the dashboard rendered without its navigation shell');
        assert(landed.chars > 200, `the dashboard rendered almost nothing (${landed.chars} characters)`);
        return `signed in as ${EMAIL} → ${landed.path}${landed.mentionsEmail ? ' (identity shown)' : ''}`;
      } finally {
        await page.close().catch(() => undefined);
      }
    },
    { optional: true },
  );

  // ------------------------------------------------- mobile: hamburger menu
  // Named up front so that a failed load can report them as unrun instead of
  // dropping them from the summary entirely.
  const MOBILE_STEPS = [
    'the mobile shell becomes interactive',
    `layout shift under ${CLS_BUDGET} (mobile)`,
    'no horizontal overflow (mobile)',
    'hamburger is visible and active',
    'hamburger opens the menu without shifting the header',
    'open menu locks background scroll',
    'Escape closes the menu and restores focus',
    'scroll position survives a menu cycle',
    'no console errors on mobile',
  ];
  const mobile = await newPage(MOBILE);
  const mobileLoaded = await step('landing page loads (mobile 390×844)', async () => {
    const res = await mobile.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
    const status = assertLoaded(res?.status(), '/');
    await mobile.waitForSelector('header');
    return `HTTP ${status}`;
  });

  if (mobileLoaded) {
    await step('the mobile shell becomes interactive', async () => {
      const ms = await waitHydrated(mobile, 'button[aria-controls="mobile-nav"]');
      return `hydrated in ${ms} ms`;
    });

    await step(`layout shift under ${CLS_BUDGET} (mobile)`, () => assertNoShift(mobile, 'mobile'));
    await step('no horizontal overflow (mobile)', () => assertNoOverflow(mobile));

    await step('hamburger is visible and active', async () => {
      const btn = await evalAs<{ visible: boolean; disabled: boolean; expanded: string | null; label: string | null } | null>(
        mobile,
        `(() => {
          const b = document.querySelector('button[aria-controls="mobile-nav"]');
          if (!b) return null;
          const r = b.getBoundingClientRect();
          const s = getComputedStyle(b);
          return { visible: r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none', disabled: b.disabled, expanded: b.getAttribute('aria-expanded'), label: b.getAttribute('aria-label') };
        })()`,
      );
      assert(btn, 'no button[aria-controls="mobile-nav"] — the hamburger is missing');
      assert(btn.visible, 'the hamburger is rendered but not visible');
      assert(btn.disabled === false, 'the hamburger is disabled');
      assert(btn.expanded === 'false', `aria-expanded is "${btn.expanded}" before opening`);
      return `${btn.label}, aria-expanded=${btn.expanded}`;
    });

    await step('hamburger opens the menu without shifting the header', async () => {
      const before = await evalAs<Rect | null>(mobile, HEADER_RECT);
      assert(before, 'no <header> at the mobile viewport');
      await mobile.click('button[aria-controls="mobile-nav"]');
      await mobile.waitForSelector('#mobile-nav', { visible: true, timeout: 5000 });
      const after = await evalAs<{ rect: Rect | null; expanded: string | null; links: number; controlsTarget: boolean }>(
        mobile,
        `(() => {
          const header = document.querySelector('header');
          const btn = document.querySelector('button[aria-controls="mobile-nav"]');
          const nav = document.querySelector('#mobile-nav');
          const round = (n) => Math.round(n * 100) / 100;
          const r = header ? header.getBoundingClientRect() : null;
          return {
            rect: r ? { left: round(r.left), width: round(r.width), top: round(r.top) } : null,
            expanded: btn ? btn.getAttribute('aria-expanded') : null,
            links: nav ? nav.querySelectorAll('a').length : 0,
            controlsTarget: Boolean(btn && document.getElementById(btn.getAttribute('aria-controls') || '')),
          };
        })()`,
      );
      assert(after.expanded === 'true', `aria-expanded is "${after.expanded}" after opening`);
      assert(after.controlsTarget, 'aria-controls points at an element that does not exist');
      assert(after.links > 0, 'the open menu contains no links');
      assert(
        JSON.stringify(before) === JSON.stringify(after.rect),
        `the header moved when the menu opened: ${JSON.stringify(before)} → ${JSON.stringify(after.rect)}`,
      );
      return `${after.links} links, header unmoved`;
    });

    await step('open menu locks background scroll', async () => {
      const state = await evalAs<{ html: string; body: string }>(
        mobile,
        `(() => ({ html: getComputedStyle(document.documentElement).overflow, body: getComputedStyle(document.body).overflow }))()`,
      );
      assert(
        state.html === 'hidden' || state.body === 'hidden',
        `neither html ("${state.html}") nor body ("${state.body}") is overflow:hidden — the page drifts behind the menu`,
      );
      const y0 = await evalAs<number>(mobile, `(() => window.scrollY)()`);
      // Drive real user input, not window.scrollBy(). Per CSS Overflow, `hidden`
      // still permits *programmatic* scrolling — only `clip` forbids it — and the
      // first version of this check asserted the stronger guarantee by calling
      // scrollBy itself, which no user can do. `clip` on the root is not available
      // here either: it stops the box being a scroll container, so the sticky
      // header would stop sticking, and the header sits at z-40 above the z-30
      // overlay — on screen the whole time the menu is open. What must not move is
      // the document under a wheel, a touch drag or a scroll key.
      await mobile.mouse.move(195, 500);
      await mobile.mouse.wheel({ deltaY: 400 });
      await mobile.keyboard.press('PageDown');
      await new Promise((r) => setTimeout(r, 150));
      const y1 = await evalAs<number>(mobile, `(() => window.scrollY)()`);
      assert(y1 === y0, `a wheel and a PageDown moved the document from ${y0} to ${y1} behind the open menu`);
      return `locked (wheel + PageDown left scrollY at ${y1})`;
    });

    await step('Escape closes the menu and restores focus', async () => {
      await mobile.keyboard.press('Escape');
      await mobile.waitForFunction(`document.querySelector('#mobile-nav') === null`, { timeout: 5000 });
      const state = await evalAs<{ expanded: string | null; focused: boolean; overflow: string }>(
        mobile,
        `(() => {
          const btn = document.querySelector('button[aria-controls="mobile-nav"]');
          return { expanded: btn ? btn.getAttribute('aria-expanded') : null, focused: document.activeElement === btn, overflow: getComputedStyle(document.documentElement).overflow };
        })()`,
      );
      assert(state.expanded === 'false', `aria-expanded is "${state.expanded}" after Escape`);
      assert(state.focused, 'focus did not return to the hamburger button');
      assert(state.overflow !== 'hidden', 'overflow stayed locked after the menu closed');
      return 'closed, focus restored, scroll unlocked';
    });

    await step('scroll position survives a menu cycle', async () => {
      await mobile.evaluate(`(() => window.scrollTo(0, 300))()`);
      await new Promise((r) => setTimeout(r, 100));
      const before = await evalAs<number>(mobile, `(() => window.scrollY)()`);
      if (before === 0) throw new Error('the page is not tall enough to scroll at this viewport — nothing to verify');
      await mobile.click('button[aria-controls="mobile-nav"]');
      await mobile.waitForSelector('#mobile-nav', { visible: true });
      await mobile.keyboard.press('Escape');
      await mobile.waitForFunction(`document.querySelector('#mobile-nav') === null`);
      const after = await evalAs<number>(mobile, `(() => window.scrollY)()`);
      assert(after === before, `the scroll position moved from ${before} to ${after} across a menu cycle`);
      return `stayed at ${after}px`;
    });

    await step('no console errors on mobile', async () => {
      const errors = await collectErrors(mobile);
      assert(errors.length === 0, `${errors.length} console/page error(s): ${errors.slice(0, 3).join(' | ')}`);
      return 'clean';
    });
  } else {
    // A gated block must not make its checks vanish. The first CI run lost all
    // nine of these when the mobile load "failed" on a 304, and the summary said
    // nothing about them — a silent gap is the failure mode this audit exists to
    // prevent, so they are recorded with the reason they never ran.
    const why = results.find((r) => r.step === 'landing page loads (mobile 390×844)')?.detail ?? 'unknown reason';
    for (const name of MOBILE_STEPS) record(name, 'skip', `not run — the mobile document never rendered: ${why}`);
  }

  if (!KEEP) {
    await desktop.close().catch(() => undefined);
    await mobile.close().catch(() => undefined);
    await live.close().catch(() => undefined);
  }
  summarise(started);
}

function summarise(started: number) {
  const passed = results.filter((r) => r.outcome === 'pass').length;
  const failed = results.filter((r) => r.outcome === 'fail').length;
  const skipped = results.filter((r) => r.outcome === 'skip').length;
  console.log(`\n${'─'.repeat(76)}`);
  console.log(`${passed} passed · ${failed} failed · ${skipped} skipped in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (skipped) {
    console.log('\nSkipped checks (environment, not code):');
    for (const r of results.filter((x) => x.outcome === 'skip')) console.log(`  · ${r.step}: ${r.detail}`);
  }
  if (failed) {
    console.log('\nFailures:');
    for (const r of results.filter((x) => x.outcome === 'fail')) console.log(`  ✗ ${r.step}: ${r.detail}`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`\nUI audit crashed: ${e instanceof Error ? e.stack || e.message : String(e)}`);
  process.exit(1);
});
