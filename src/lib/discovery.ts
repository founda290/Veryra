// Page discovery engine: sitemap + robots + internal-link BFS with strict limits.
import { safeFetch } from './ssrf';
import { normalizeUrl, isSameOrigin, extractLinks, parseSitemap, parseRobotsDisallows, matchesExclusion } from './url-utils';
import type { ScanConfig } from './types';

export interface DiscoveredCandidate {
  url: string;
  depth: number;
  source: 'seed' | 'sitemap' | 'link' | 'custom';
}

export async function discoverPages(
  seedUrl: string,
  config: ScanConfig,
): Promise<{ pages: DiscoveredCandidate[]; robotsDisallows: string[]; notes: string[] }> {
  const notes: string[] = [];
  // maxPages 0 = uncapped: discovery takes every page it can find.
  const pageBudget = config.maxPages > 0 ? config.maxPages : Number.MAX_SAFE_INTEGER;
  const seen = new Map<string, DiscoveredCandidate>();
  const add = (raw: string, depth: number, source: DiscoveredCandidate['source']) => {
    const n = normalizeUrl(raw, { keepQuery: config.includeQueryParams });
    if (!n) return;
    if (!isSameOrigin(n, seedUrl)) return;
    if (matchesExclusion(n, config.excludePatterns)) return;
    if (!seen.has(n)) seen.set(n, { url: n, depth, source });
  };

  // Seed + custom URLs.
  add(seedUrl, 0, 'seed');
  for (const u of config.customUrls || []) add(u, 0, 'custom');

  // Robots.txt
  let robotsDisallows: string[] = [];
  try {
    const origin = new URL(seedUrl).origin;
    const robots = await safeFetch(`${origin}/robots.txt`, { timeoutMs: 8000, maxBytes: 200_000 });
    if (robots.ok) {
      robotsDisallows = parseRobotsDisallows(robots.body);
      notes.push(`robots.txt parsed: ${robotsDisallows.length} disallow rule(s).`);
      const sitemapMatch = robots.body.match(/sitemap:\s*(\S+)/i);
      if (sitemapMatch) notes.push(`robots.txt advertises sitemap: ${sitemapMatch[1]}`);
    }
  } catch {
    /* robots optional */
  }

  // Sitemap discovery (site mode only).
  if (config.mode === 'site') {
    try {
      const origin = new URL(seedUrl).origin;
      const sm = await safeFetch(`${origin}/sitemap.xml`, { timeoutMs: 8000, maxBytes: 3_000_000 });
      if (sm.ok) {
        const { urls, sitemaps } = parseSitemap(sm.body, sm.finalUrl);
        for (const u of urls) add(u, 0, 'sitemap');
        notes.push(`sitemap.xml: ${urls.length} URL(s), ${sitemaps.length} nested sitemap(s).`);
        for (const nested of sitemaps.slice(0, 3)) {
          const sub = await safeFetch(nested, { timeoutMs: 8000, maxBytes: 3_000_000 });
          if (sub.ok) for (const u of parseSitemap(sub.body, sub.finalUrl).urls) add(u, 0, 'sitemap');
        }
      } else {
        notes.push('No sitemap.xml found; falling back to link discovery.');
      }
    } catch {
      notes.push('Sitemap fetch failed; falling back to link discovery.');
    }
  }

  // BFS over internal links.
  if (config.mode !== 'single' && config.maxDepth > 0) {
    const queue: DiscoveredCandidate[] = [...seen.values()].filter((p) => p.depth < config.maxDepth);
    const visitedFetch = new Set<string>();
    while (queue.length && seen.size < pageBudget) {
      const current = queue.shift()!;
      if (visitedFetch.has(current.url)) continue;
      visitedFetch.add(current.url);
      if (current.depth >= config.maxDepth) continue;
      const res = await safeFetch(current.url, { timeoutMs: 12000, maxBytes: 3_000_000 });
      if (!res.ok) continue;
      for (const link of extractLinks(res.body, res.finalUrl)) {
        const before = seen.size;
        add(link, current.depth + 1, 'link');
        if (seen.size > before) {
          const n = normalizeUrl(link, { keepQuery: config.includeQueryParams });
          if (n) queue.push({ url: n, depth: current.depth + 1, source: 'link' });
        }
        if (seen.size >= pageBudget) break;
      }
    }
  }

  const pages = [...seen.values()].slice(0, pageBudget);
  notes.push(
    `Discovery complete: ${pages.length} page(s) within limits (max ${config.maxPages > 0 ? config.maxPages : 'no cap'}, depth ${config.maxDepth}).`,
  );
  return { pages, robotsDisallows, notes };
}
