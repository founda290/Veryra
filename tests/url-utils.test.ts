import { describe, expect, it } from 'vitest';
import {
  normalizeUrl,
  isSameOrigin,
  looksLikePage,
  extractLinks,
  parseSitemap,
  parseRobotsDisallows,
  matchesExclusion,
  validateScanUrl,
} from '@/lib/url-utils';

describe('normalizeUrl', () => {
  it('normalizes scheme, host case, trailing slash and default ports', () => {
    expect(normalizeUrl('HTTP://Example.COM:80/a/')).toBe('http://example.com/a');
    expect(normalizeUrl('https://example.com:443')).toBe('https://example.com/');
    expect(normalizeUrl('https://example.com/a#frag')).toBe('https://example.com/a');
  });

  it('strips tracking parameters but keeps meaningful ones', () => {
    expect(normalizeUrl('https://example.com/a?utm_source=newsletter&page=2')).toBe('https://example.com/a?page=2');
    expect(normalizeUrl('https://example.com/a?fbclid=xyz')).toBe('https://example.com/a');
    // keepQuery preserves everything, including tracking parameters.
    expect(normalizeUrl('https://example.com/a?utm_source=x', { keepQuery: true })).toContain('utm_source=x');
  });

  it('rejects non-http(s) input', () => {
    expect(normalizeUrl('ftp://example.com')).toBeNull();
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
    expect(normalizeUrl('')).toBeNull();
  });
});

describe('isSameOrigin', () => {
  it('matches protocol, host and port exactly', () => {
    expect(isSameOrigin('https://example.com/a', 'https://example.com/b')).toBe(true);
    expect(isSameOrigin('https://example.com/a', 'http://example.com/b')).toBe(false); // no silent downgrade
    expect(isSameOrigin('https://example.com/a', 'https://example.com:443/b')).toBe(true); // default port
    expect(isSameOrigin('https://example.com/a', 'https://sub.example.com/b')).toBe(false);
    expect(isSameOrigin('https://example.com:8443/a', 'https://example.com/b')).toBe(false);
  });
});

describe('looksLikePage', () => {
  it('excludes obvious binary and asset extensions', () => {
    expect(looksLikePage('https://example.com/pricing')).toBe(true);
    expect(looksLikePage('https://example.com/logo.png')).toBe(false);
    expect(looksLikePage('https://example.com/report.pdf')).toBe(false);
    expect(looksLikePage('https://example.com/app.js')).toBe(false);
    expect(looksLikePage('https://example.com/font.woff2')).toBe(false);
  });
});

describe('extractLinks', () => {
  it('resolves relative hrefs against the base and ignores non-http schemes', () => {
    const html = `
      <a href="/pricing">Pricing</a>
      <a href="about">About</a>
      <a href="https://other.example/x">Other</a>
      <a href="mailto:x@y.z">Mail</a>
      <a href="tel:+123">Tel</a>
      <a href="#section">Anchor</a>
      <a href="javascript:void(0)">JS</a>`;
    const links = extractLinks(html, 'https://example.com/blog/post-1');
    expect(links).toContain('https://example.com/pricing');
    expect(links).toContain('https://example.com/blog/about');
    expect(links).toContain('https://other.example/x');
    expect(links.some((l) => l.startsWith('mailto:'))).toBe(false);
    expect(links.some((l) => l.startsWith('tel:'))).toBe(false);
    expect(links.some((l) => l.startsWith('javascript:'))).toBe(false);
    expect(links.some((l) => l.includes('#section'))).toBe(false);
  });

  it('survives malformed markup without throwing', () => {
    expect(() => extractLinks('<a href=', 'https://example.com')).not.toThrow();
    expect(extractLinks('<a href=>x</a>', 'https://example.com')).toEqual([]);
  });
});

describe('parseSitemap', () => {
  it('reads <loc> entries and nested sitemap indexes', () => {
    const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://example.com/sitemap-1.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemap(index, 'https://example.com/sitemap.xml').sitemaps).toEqual(['https://example.com/sitemap-1.xml']);

    const urls = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://example.com/</loc></url>
      <url><loc>/pricing</loc></url>
      <url><loc>https://example.com/about</loc><priority>0.5</priority></url></urlset>`;
    const parsed = parseSitemap(urls, 'https://example.com/sitemap.xml');
    expect(parsed.urls).toContain('https://example.com/');
    expect(parsed.urls).toContain('https://example.com/pricing');
    expect(parsed.urls).toContain('https://example.com/about');
  });

  it('returns empty lists for garbage input', () => {
    expect(parseSitemap('not xml at all', 'https://example.com')).toEqual({ urls: [], sitemaps: [] });
  });
});

describe('parseRobotsDisallows', () => {
  it('collects disallow paths', () => {
    const robots = `User-agent: *\nDisallow: /admin\nDisallow: /private/\nAllow: /private/public\nSitemap: https://example.com/s.xml`;
    const disallows = parseRobotsDisallows(robots);
    expect(disallows).toContain('/admin');
    expect(disallows).toContain('/private/');
  });

  it('ignores comment lines and empty disallows', () => {
    expect(parseRobotsDisallows('# comment\nUser-agent: *\nDisallow:\n')).toEqual([]);
  });
});

describe('matchesExclusion', () => {
  it('matches path prefixes and * wildcards against the path', () => {
    expect(matchesExclusion('https://example.com/admin/users', ['/admin'])).toBe(true);
    expect(matchesExclusion('https://example.com/pricing', ['/admin'])).toBe(false);
    expect(matchesExclusion('https://example.com/blog/2026/post', ['/blog/*/post'])).toBe(true);
    expect(matchesExclusion('https://example.com/blog/post', ['/blog/*/post'])).toBe(false);
    expect(matchesExclusion('https://example.com/', [])).toBe(false);
    // Patterns are matched against the path, not the query string.
    expect(matchesExclusion('https://example.com/a?session=1', ['session='])).toBe(false);
  });
});

describe('validateScanUrl', () => {
  it('accepts public http(s) URLs and normalizes them', () => {
    const ok = validateScanUrl('https://Example.com/path/');
    expect(ok.ok).toBe(true);
    expect(ok.url).toBe('https://example.com/path'); // host lowercased, trailing slash removed

    const root = validateScanUrl('https://example.com/');
    expect(root.url).toBe('https://example.com/'); // root keeps its slash
  });

  it('rejects URLs with embedded credentials', () => {
    const res = validateScanUrl('https://user:pass@example.com/');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/credential/i);
  });

  it('rejects empty, malformed and non-http schemes with a reason', () => {
    for (const bad of ['', '   ', 'example.com', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)']) {
      const result = validateScanUrl(bad);
      expect(result.ok, bad).toBe(false);
      expect(typeof result.error).toBe('string');
    }
  });
});
