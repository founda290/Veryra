// SSRF protection: DNS resolution + IP range enforcement.
// Production: localhost/private/reserved always blocked.
// Dev/test: VEYRA_ALLOW_LOCALHOST=1 permits loopback (fixture sites only).
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Expand an IPv6 literal into eight 16-bit numbers, or null when malformed. */
function expandV6(ip: string): number[] | null {
  let text = ip.toLowerCase().trim();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  // IPv4 tail (e.g. ::ffff:192.168.0.1 or 64:ff9b::10.0.0.1)
  const v4Tail = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4Tail) {
    const parts = v4Tail[1].split('.').map(Number);
    if (parts.some((n) => n > 255)) return null;
    const hex = `${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
    text = text.slice(0, text.length - v4Tail[1].length) + hex;
  }
  const [headRaw, tailRaw] = text.split('::');
  if (text.split('::').length > 2) return null;
  const parseGroups = (chunk: string) => (chunk ? chunk.split(':') : []);
  const head = parseGroups(headRaw);
  const tail = tailRaw === undefined ? [] : parseGroups(tailRaw);
  const groups: string[] = [...head];
  if (tailRaw !== undefined) {
    const fill = 8 - head.length - tail.length;
    if (fill < 0) return null;
    for (let i = 0; i < fill; i++) groups.push('0');
    groups.push(...tail);
  }
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return Number.NaN;
    return parseInt(g, 16);
  });
  if (nums.some((n) => Number.isNaN(n))) return null;
  return nums;
}

/** The IPv4 embedded in a 6to4, Teredo or NAT64 address, when there is one. */
function embeddedV4(groups: number[]): string | null {
  const hexToV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  // 6to4: 2002:V4HI:V4LO::/48
  if (groups[0] === 0x2002) return hexToV4(groups[1], groups[2]);
  // Teredo: 2001:0000::/32 — the client address is the last 32 bits, inverted.
  if (groups[0] === 0x2001 && groups[1] === 0x0000) {
    return hexToV4(~groups[6] & 0xffff, ~groups[7] & 0xffff);
  }
  // NAT64 well-known prefix: 64:ff9b::/96
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0 && groups[3] === 0) {
    return hexToV4(groups[4], groups[5]);
  }
  return null;
}

function isBlockedV6(groups: number[], allowLocal: boolean): boolean {
  const [g0, g1] = groups;
  const allZero = groups.every((g) => g === 0);
  if (allZero) return true; // :: unspecified
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return !allowLocal; // ::1 loopback
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x0100 && g1 === 0x0000) return true; // 100::/64 discard-only
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if ((g0 & 0xfffe) === 0x2000 && g1 === 0x0000) return true; // 2000::/3 reserved block
  const v4 = embeddedV4(groups);
  if (v4) return isBlockedIp(v4); // 6to4 / Teredo / NAT64
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const version = isIP(ip);
  if (!version) return true; // fail closed on unparseable input
  const allowLocal = process.env.VEYRA_ALLOW_LOCALHOST === '1';

  if (version === 6) {
    // IPv4-mapped addresses are judged as the IPv4 they carry.
    const mapped = ip.toLowerCase().match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mapped) return isBlockedIp(mapped[1]);
    const groups = expandV6(ip);
    if (!groups) return true;
    return isBlockedV6(groups, allowLocal);
  }

  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 127) return !allowLocal; // loopback
  if (a === 10) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 0) return true; // unspecified / software
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  if (a === 192 && b === 0) return true; // IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 240) return true; // reserved
  return false;
}

export const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata', 'instance-data']);

export async function assertUrlSafe(rawUrl: string): Promise<{ ok: boolean; error?: string }> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid URL.' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Only http(s) URLs are allowed.' };
  const host = u.hostname.toLowerCase();
  const allowLocal = process.env.VEYRA_ALLOW_LOCALHOST === '1';
  if (BLOCKED_HOSTNAMES.has(host) && !allowLocal) return { ok: false, error: `Access to ${host} is blocked.` };
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) {
    return { ok: false, error: 'Internal hostnames are blocked.' };
  }
  // Block non-standard ports (SSRF to internal services).
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  if (![80, 443].includes(port) && !allowLocal) return { ok: false, error: `Port ${port} is blocked.` };
  if (allowLocal && (port < 1 || port > 65535)) return { ok: false, error: 'Invalid port.' };

  // Literal IP hostnames are checked directly.
  if (isIP(host)) {
    if (isBlockedIp(host)) return { ok: false, error: 'Destination IP is blocked by policy.' };
    return { ok: true };
  }
  // DNS resolution check (defends against DNS rebinding at request time;
  // the fetch layer re-checks redirects the same way).
  try {
    const records = await lookup(host, { all: true, verbatim: true });
    if (!records.length) return { ok: false, error: 'Hostname did not resolve.' };
    for (const r of records) {
      if (isBlockedIp(r.address)) return { ok: false, error: 'Hostname resolves to a blocked address.' };
    }
  } catch {
    return { ok: false, error: 'DNS resolution failed for hostname.' };
  }
  return { ok: true };
}

// Safe fetch with redirect re-validation and size/timeout limits.
export async function safeFetch(
  url: string,
  opts: { timeoutMs?: number; maxBytes?: number; method?: string } = {},
): Promise<{ ok: boolean; status: number; body: string; finalUrl: string; error?: string }> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  const maxBytes = opts.maxBytes ?? 5_000_000;
  let current = url;
  for (let hop = 0; hop <= 5; hop++) {
    const check = await assertUrlSafe(current);
    if (!check.ok) return { ok: false, status: 0, body: '', finalUrl: current, error: check.error };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(current, {
        method: opts.method ?? 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'user-agent': 'VeyraScanner/1.0 (+https://veyra.app)' },
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get('location');
        if (!loc) return { ok: false, status: res.status, body: '', finalUrl: current, error: 'Redirect without location.' };
        current = new URL(loc, current).toString();
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes)
        return { ok: false, status: res.status, body: '', finalUrl: current, error: 'Response exceeds size limit.' };
      return { ok: res.ok, status: res.status, body: buf.toString('utf8'), finalUrl: current };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'fetch failed';
      return { ok: false, status: 0, body: '', finalUrl: current, error: msg.includes('abort') ? 'Request timed out.' : msg };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: 0, body: '', finalUrl: current, error: 'Too many redirects.' };
}
