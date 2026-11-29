// URL normalisation, validation and discovery helpers.

export function normalizeUrl(raw: string, opts: { keepQuery?: boolean } = {}): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  u.username = '';
  u.password = '';
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  if (!opts.keepQuery) {
    // Strip tracking / volatile params by default; keep meaningful ones only when requested.
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) {
      if (!/^(utm_|fbclid|gclid|msclkid|mc_|igshid|_ga|ref$)/i.test(k)) keep.set(k, v);
    }
    u.search = keep.toString();
  }
  // Remove trailing slash except root, collapse duplicate slashes in path.
  let path = u.pathname.replace(/\/{2,}/g, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  u.pathname = path || '/';
  return u.toString();
}

export function isSameOrigin(a: string, b: string): boolean {
  // Scheme matters: https://example.com and http://example.com are different
  // origins, and crawling must not silently downgrade.
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

const BLOCKED_EXT =
  /\.(png|jpe?g|gif|svg|webp|avif|ico|css|js|mjs|map|woff2?|ttf|otf|eot|pdf|zip|gz|mp4|webm|mp3|wav|ogg|xml|json|txt|rss|atom)(\?|$)/i;
export function looksLikePage(url: string): boolean {
  try {
    const u = new URL(url);
    if (BLOCKED_EXT.test(u.pathname)) return false;
    if (/^\/(mailto|tel):/.test(url)) return false;
    return true;
  } catch {
    return false;
  }
}

export function extractLinks(html: string, base: string): string[] {
  const out = new Set<string>();
  const re = /<a\s[^>]*href\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const href = m[1].trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|data):/i.test(href)) continue;
    try {
      const abs = new URL(href, base).toString();
      if (looksLikePage(abs)) out.add(abs);
    } catch {
      /* ignore malformed */
    }
  }
  return [...out];
}

export function parseSitemap(xml: string, base: string): { urls: string[]; sitemaps: string[] } {
  const urls: string[] = [],
    sitemaps: string[] = [];
  const locRe = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = locRe.exec(xml)) !== null) {
    try {
      const abs = new URL(m[1].trim(), base).toString();
      if (/sitemap[^/]*\.xml$/i.test(abs)) sitemaps.push(abs);
      else if (looksLikePage(abs)) urls.push(abs);
    } catch {
      /* ignore */
    }
  }
  return { urls, sitemaps };
}

export function parseRobotsDisallows(robotsTxt: string): string[] {
  const out: string[] = [];
  for (const line of robotsTxt.split('\n')) {
    const t = line.trim();
    if (/^disallow:\s*\//i.test(t)) {
      const p = t.split(':')[1]?.trim();
      if (p && p !== '/') out.push(p);
    }
  }
  return out;
}

export function matchesExclusion(url: string, patterns: string[]): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  return patterns.some((p) => {
    if (!p) return false;
    if (p.includes('*')) {
      const re = new RegExp(
        '^' +
          p
            .split('*')
            .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('.*') +
          '$',
      );
      return re.test(path);
    }
    return path.startsWith(p);
  });
}

export function validateScanUrl(raw: string): { ok: boolean; url?: string; error?: string } {
  // Check credentials on the *raw* URL first: normalizeUrl strips them, so
  // checking afterwards could never see them and would silently drop secrets.
  try {
    const pre = new URL(raw.trim());
    if (pre.username || pre.password) {
      return { ok: false, error: 'URLs with embedded credentials are not accepted. Remove the user:pass@ part.' };
    }
  } catch {
    /* handled by normalizeUrl below */
  }

  const n = normalizeUrl(raw);
  if (!n) return { ok: false, error: 'Enter a valid http(s) URL.' };
  try {
    const u = new URL(n);
    if (!u.hostname) return { ok: false, error: 'URL must include a hostname.' };
    if (u.username || u.password) return { ok: false, error: 'URLs with embedded credentials are not accepted.' };
    return { ok: true, url: n };
  } catch {
    return { ok: false, error: 'Invalid URL.' };
  }
}
