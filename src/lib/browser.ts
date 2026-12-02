// Browser engine: real Chromium capture via puppeteer-core + @sparticuz/chromium.
// Firefox/WebKit are served by a Playwright worker environment (a separate
// worker deployment, see BROWSER-ENGINE.md §12) — this module
// probes availability honestly and never claims an engine it cannot launch.
import type { DevicePreset } from './devices';
import type { BrowserEngine } from './types';
import { logger } from './logger';
import { EXTERNAL_CAPTURE_MESSAGE, isServerless, NO_BROWSER_MESSAGE } from './runtime';
import { workerDispatchInfo } from './worker-dispatch';

export interface EngineProbe {
  engine: BrowserEngine;
  available: boolean;
  detail: string;
}

let chromiumExe: string | null = null;
let browserPromise: Promise<unknown> | null = null;

async function getBrowser(): Promise<unknown> {
  if (browserPromise) return browserPromise;
  browserPromise = (async () => {
    // A serverless function cannot run a browser: no long-lived process, no
    // writable root for the ~300 MB browser, and a request timeout far shorter
    // than a full-page capture. Fail with the reason instead of importing the
    // engine and dying obscurely (or shipping 60 MB of browser into a function
    // that can never use it — see outputFileTracingExcludes in next.config.mjs).
    if (isServerless()) throw new Error(NO_BROWSER_MESSAGE);
    const chromium = (await import('@sparticuz/chromium')).default;
    const puppeteer = (await import('puppeteer-core')).default;
    if (!chromiumExe) chromiumExe = await chromium.executablePath();
    const browser = await puppeteer.launch({
      args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'],
      executablePath: chromiumExe,
      headless: true,
    });
    return browser;
  })();
  return browserPromise;
}

export async function probeEngines(): Promise<EngineProbe[]> {
  const probes: EngineProbe[] = [];
  if (isServerless()) {
    // On a serverless host no engine can launch here — but when auto-dispatch
    // is configured, Chromium captures are executed by the external worker, so
    // the probe reports that posture instead of demanding a token that is set.
    const external = workerDispatchInfo().configured;
    probes.push({
      engine: 'chromium',
      available: false,
      detail: external ? EXTERNAL_CAPTURE_MESSAGE : NO_BROWSER_MESSAGE,
    });
    probes.push({
      engine: 'firefox',
      available: false,
      detail: external
        ? 'Executed on the external worker only with a Playwright Firefox build — the GitHub Actions worker ships Chromium; see BROWSER-ENGINE.md §12'
        : 'Requires a worker with the Playwright Firefox build — see BROWSER-ENGINE.md §12',
    });
    probes.push({
      engine: 'webkit',
      available: false,
      detail: external
        ? 'Executed on the external worker only with a Playwright WebKit build — the GitHub Actions worker ships Chromium; see BROWSER-ENGINE.md §12'
        : 'Requires a worker with the Playwright WebKit build — see BROWSER-ENGINE.md §12',
    });
    return probes;
  }
  try {
    const browser = (await getBrowser()) as { version: () => string };
    probes.push({ engine: 'chromium', available: true, detail: `Chromium ${browser.version()}` });
  } catch (e) {
    probes.push({ engine: 'chromium', available: false, detail: e instanceof Error ? e.message : 'Chromium unavailable' });
  }
  // Firefox/WebKit require Playwright browser builds in the worker environment.
  probes.push({
    engine: 'firefox',
    available: false,
    detail: 'Requires a worker with the Playwright Firefox build — see BROWSER-ENGINE.md §12',
  });
  probes.push({
    engine: 'webkit',
    available: false,
    detail: 'Requires a worker with the Playwright WebKit build — see BROWSER-ENGINE.md §12',
  });
  return probes;
}

export interface CaptureResult {
  png: Buffer;
  width: number;
  height: number;
  title: string;
  httpStatus: number | null;
  finalUrl: string | null;
  sections: {
    sectionType: string;
    selectorReference: string;
    boundingBox: { x: number; y: number; width: number; height: number };
    metadata: Record<string, unknown>;
    confidence: number;
  }[];
  profile: {
    typography: { families: string[]; sizes: number[]; weights: number[]; lineHeights: number[] };
    colors: { primary: string | null; background: string | null; text: string | null; accent: string | null; palette: string[] };
    spacing: { commonGaps: number[]; sectionPadding: number[] };
    layout: { maxContainerWidth: number | null; hasHorizontalOverflow: boolean; overflowPx: number };
    accessibility: {
      imagesMissingAlt: number;
      imagesTotal: number;
      headingOrder: string[];
      inputsMissingLabel: number;
      inputsTotal: number;
      smallTouchTargets: number;
    };
    designTokens: Record<string, string>;
  };
  html: string;
  /** True when a full-page capture stopped short of the document height. */
  partial: boolean;
  /** Measured document height in CSS pixels (null when it could not be read). */
  documentHeight: number | null;
  /** The pixel height a complete full-page capture would have had. */
  requestedHeight: number | null;
}

const SECTION_SCRIPT = `
() => {
  const typeFor = (el) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    const cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    const id = (el.id || '').toLowerCase();
    const hay = tag + ' ' + role + ' ' + cls + ' ' + id;
    if (tag === 'header' || /header|masthead/.test(hay)) return 'header';
    if (tag === 'nav' || role === 'navigation') return 'navigation';
    if (tag === 'footer' || /footer/.test(hay)) return 'footer';
    if (tag === 'main' || role === 'main') return 'main';
    if (/hero|banner|jumbotron/.test(hay)) return 'hero';
    if (/about/.test(hay)) return 'about';
    if (/feature|benefit/.test(hay)) return 'features';
    if (/service/.test(hay)) return 'services';
    if (/product|shop/.test(hay)) return 'products';
    if (/portfolio|work|gallery/.test(hay)) return 'portfolio';
    if (/testimonial|review/.test(hay)) return 'testimonials';
    if (/pricing|price|plan/.test(hay)) return 'pricing';
    if (/stat|metric|number/.test(hay)) return 'statistics';
    if (/faq|accordion/.test(hay)) return 'faq';
    if (/cta|call-to-action|signup|subscribe/.test(hay)) return 'cta';
    if (/blog|article|news/.test(hay)) return 'blog';
    if (/contact/.test(hay)) return 'contact';
    if (tag === 'section' || tag === 'article') return 'section';
    return null;
  };
  const out = [];
  const seen = new Set();
  const candidates = document.querySelectorAll('header, nav, footer, main, section, article, [role="banner"], [role="navigation"], [role="contentinfo"], [role="main"]');
  candidates.forEach((el) => {
    const t = typeFor(el);
    if (!t || seen.has(el)) return;
    seen.add(el);
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 20) return;
    const cs = getComputedStyle(el);
    out.push({
      sectionType: t,
      selectorReference: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0,2).join('.') : ''),
      boundingBox: { x: Math.round(r.x + window.scrollX), y: Math.round(r.y + window.scrollY), width: Math.round(r.width), height: Math.round(r.height) },
      metadata: { background: cs.backgroundColor, color: cs.color, fontFamily: cs.fontFamily, fontSize: cs.fontSize, padding: cs.padding, margin: cs.margin, text: (el.textContent || '').trim().slice(0, 120) },
      confidence: el.tagName.toLowerCase() === 'header' || el.tagName.toLowerCase() === 'footer' || el.tagName.toLowerCase() === 'nav' ? 0.95 : 0.75,
    });
  });
  return out.slice(0, 40);
}`;

const PROFILE_SCRIPT = `
() => {
  const families = new Set(), sizes = new Set(), weights = new Set(), lineHeights = new Set();
  const colors = new Map(), gaps = new Set(), paddings = new Set();
  const bump = (c) => { if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') colors.set(c, (colors.get(c) || 0) + 1); };
  document.querySelectorAll('body, body *').forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.fontFamily) families.add(cs.fontFamily.split(',')[0].trim());
    const fs = parseFloat(cs.fontSize); if (fs) sizes.add(Math.round(fs * 10) / 10);
    const fw = parseInt(cs.fontWeight); if (fw) weights.add(fw);
    const lh = parseFloat(cs.lineHeight); if (lh) lineHeights.add(Math.round(lh * 100) / 100);
    bump(cs.backgroundColor); bump(cs.color);
    const gap = parseFloat(cs.gap); if (gap) gaps.add(Math.round(gap));
    const pad = parseFloat(cs.paddingTop); if (pad) paddings.add(Math.round(pad));
  });
  const sorted = [...colors.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const docW = document.documentElement.scrollWidth, winW = window.innerWidth;
  let maxContainer = null;
  document.querySelectorAll('body > *').forEach((el) => { const w = el.getBoundingClientRect().width; if (w && (!maxContainer || w > maxContainer)) maxContainer = Math.round(w); });
  const imgs = [...document.querySelectorAll('img')];
  const inputs = [...document.querySelectorAll('input, select, textarea')];
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => h.tagName.toLowerCase());
  let smallTargets = 0;
  document.querySelectorAll('a, button').forEach((el) => { const r = el.getBoundingClientRect(); if ((r.height > 0 && r.height < 24) || (r.width > 0 && r.width < 24)) smallTargets++; });
  const tokens = {};
  if (sorted[0]) tokens['--color-surface'] = sorted[0];
  if (sorted[1]) tokens['--color-text'] = sorted[1];
  const bodyCs = getComputedStyle(document.body);
  tokens['--font-body'] = bodyCs.fontFamily;
  tokens['--font-size-body'] = bodyCs.fontSize;
  return {
    typography: { families: [...families].slice(0, 8), sizes: [...sizes].sort((a,b)=>a-b).slice(0, 20), weights: [...weights].sort((a,b)=>a-b), lineHeights: [...lineHeights].sort((a,b)=>a-b).slice(0, 10) },
    colors: { primary: sorted[0] || null, background: bodyCs.backgroundColor, text: bodyCs.color, accent: sorted[2] || null, palette: sorted.slice(0, 12) },
    spacing: { commonGaps: [...gaps].sort((a,b)=>a-b).slice(0, 12), sectionPadding: [...paddings].sort((a,b)=>a-b).slice(0, 12) },
    layout: { maxContainerWidth: maxContainer, hasHorizontalOverflow: docW > winW + 1, overflowPx: Math.max(0, docW - winW) },
    accessibility: {
      imagesMissingAlt: imgs.filter((i) => !i.hasAttribute('alt')).length, imagesTotal: imgs.length,
      headingOrder: headings.slice(0, 20),
      inputsMissingLabel: inputs.filter((i) => !i.id || !document.querySelector('label[for="' + i.id + '"]')).length, inputsTotal: inputs.length,
      smallTouchTargets: smallTargets,
    },
    designTokens: tokens,
  };
}`;

export async function capturePage(opts: {
  url: string;
  device: DevicePreset;
  engine: BrowserEngine;
  captureType: 'full-page' | 'viewport';
  readiness: 'domcontentloaded' | 'load' | 'networkidle';
  delayMs: number;
  extractSections: boolean;
  timeoutMs?: number;
  htmlOverride?: string; // for redesign preview re-render
}): Promise<CaptureResult> {
  if (opts.engine !== 'chromium') {
    throw new Error(
      `Engine "${opts.engine}" is not available in this worker. Chromium is available; Firefox/WebKit require a worker with the Playwright builds installed (see BROWSER-ENGINE.md §12).`,
    );
  }
  const browser = (await getBrowser()) as {
    newPage: () => Promise<unknown>;
  };
  const page = (await browser.newPage()) as {
    setViewport: (v: unknown) => Promise<void>;
    setUserAgent?: (ua: string) => Promise<void>;
    goto: (u: string, o: unknown) => Promise<{ status: () => number | null; url: () => string } | null>;
    url: () => string;
    setContent: (h: string, o: unknown) => Promise<void>;
    evaluate: (fn: string) => Promise<unknown>;
    screenshot: (o: unknown) => Promise<Buffer>;
    title: () => Promise<string>;
    content: () => Promise<string>;
    close: () => Promise<void>;
  };
  try {
    await page.setViewport({
      width: opts.device.width,
      height: opts.device.height,
      deviceScaleFactor: opts.device.deviceScaleFactor,
      isMobile: opts.device.isMobile,
      hasTouch: opts.device.hasTouch,
    });
    if (opts.device.userAgent && page.setUserAgent) await page.setUserAgent(opts.device.userAgent);
    const waitUntil = opts.readiness === 'networkidle' ? 'networkidle2' : opts.readiness;
    let httpStatus: number | null = null;
    if (opts.htmlOverride) {
      await page.setContent(opts.htmlOverride, { waitUntil, timeout: opts.timeoutMs ?? 30000 });
    } else {
      const response = await page.goto(opts.url, { waitUntil, timeout: opts.timeoutMs ?? 30000 });
      httpStatus = response ? response.status() : null;
    }
    const finalUrl = page.url() || opts.url;
    if (opts.delayMs > 0) await new Promise((r) => setTimeout(r, opts.delayMs));
    // Scroll through the page to trigger lazy-loaded content, then return to top.
    await page
      .evaluate(
        `(async () => {
      const h = document.documentElement.scrollHeight;
      for (let y = 0; y < h; y += Math.max(300, window.innerHeight / 2)) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); }
      window.scrollTo(0, 0);
    })()`,
      )
      .catch(() => undefined);
    const title = await page.title().catch(() => '');
    // SECTION_SCRIPT and PROFILE_SCRIPT are bare `() => {...}` source strings.
    // page.evaluate treats a string argument as an *expression*, so evaluating
    // `() => {...}` yields the function value itself, which serialises back to
    // `undefined` — the function is never called. Wrap each in an IIFE so it is
    // actually invoked, exactly like the scroll and document-height evaluates
    // below. Without this, every real capture returned `sections === undefined`
    // and `profile === undefined`: no sections were stored, the saved profile had
    // no typography, the audit 500'd and exports crashed reading `.families`.
    // The unit tests mock the browser, so only this real-browser path exposes it.
    const sections = opts.extractSections ? ((await page.evaluate('(' + SECTION_SCRIPT + ')()')) as CaptureResult['sections']) : [];
    const profile = (await page.evaluate('(' + PROFILE_SCRIPT + ')()')) as CaptureResult['profile'];
    const html = await page.content().catch(() => '');

    // Measure the document *before* the screenshot so a capture that stops short
    // (Chromium texture limits, infinitely growing pages, late layout) can be
    // reported as partial instead of being presented as complete.
    const documentHeight = await page
      .evaluate(
        `(() => {
      const el = document.documentElement, body = document.body;
      return Math.max(el ? el.scrollHeight : 0, body ? body.scrollHeight : 0, el ? el.offsetHeight : 0);
    })()`,
      )
      .then((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null))
      .catch(() => null);

    const png = await page.screenshot({ type: 'png', fullPage: opts.captureType === 'full-page' });
    // Read actual dimensions from the PNG header rather than trusting the request.
    const width = png.readUInt32BE(16),
      height = png.readUInt32BE(20);

    const scale = opts.device.deviceScaleFactor || 1;
    const isFullPage = opts.captureType === 'full-page';
    const requestedHeight = isFullPage && documentHeight ? Math.round(documentHeight * scale) : null;
    // A complete capture is within 1% of the requested height (rounding, scrollbars).
    const partial = Boolean(isFullPage && requestedHeight && height < requestedHeight * 0.99);
    if (partial) {
      logger.warn('browser', 'partial capture — renderer stopped short of the document height', {
        url: opts.url,
        device: opts.device.id,
        capturedHeight: height,
        requestedHeight,
        documentHeight,
        scale,
      });
    }
    return { png, width, height, title, httpStatus, finalUrl, sections, profile, html, partial, documentHeight, requestedHeight };
  } finally {
    await page.close().catch(() => undefined);
  }
}

// Re-render an HTML snapshot with injected CSS overrides (redesign preview).
export async function renderPreview(
  html: string,
  css: string,
  device: DevicePreset,
): Promise<{ png: Buffer; width: number; height: number }> {
  const injected = html.replace(/<\/head>/i, `<style data-veyra-override>${css}</style></head>`);
  const result = await capturePage({
    url: 'about:blank',
    device,
    engine: 'chromium',
    captureType: 'full-page',
    readiness: 'load',
    delayMs: 300,
    extractSections: false,
    htmlOverride: injected,
  });
  return { png: result.png, width: result.width, height: result.height };
}

export async function closeBrowser(): Promise<void> {
  try {
    const b = (await getBrowser()) as { close: () => Promise<void> };
    await b.close();
    browserPromise = null;
  } catch {
    /* already closed */
  }
}
export { logger };
