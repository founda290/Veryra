import { describe, expect, it, afterEach } from 'vitest';
import { isBlockedIp, assertUrlSafe, BLOCKED_HOSTNAMES } from '@/lib/ssrf';

const ALLOW = 'VEYRA_ALLOW_LOCALHOST';
const original = process.env[ALLOW];
afterEach(() => {
  if (original === undefined) delete process.env[ALLOW];
  else process.env[ALLOW] = original;
});

describe('isBlockedIp', () => {
  it('blocks loopback, private, link-local and reserved IPv4 ranges', () => {
    for (const ip of [
      '127.0.0.1',
      '127.5.5.5',
      '10.1.2.3',
      '192.168.0.1',
      '172.16.5.4',
      '172.31.255.255',
      '169.254.169.254',
      '0.0.0.0',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      '100.64.0.1',
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('blocks IPv6 loopback, unique-local, link-local and IPv4-mapped addresses', () => {
    for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('allows genuine public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });

  it('blocks IPv6 documentation, discard-only, multicast and reserved prefixes', () => {
    for (const ip of ['2001:db8::1', '100::1', 'ff02::1', '2001:0000::1', '::']) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('judges IPv4-embedded IPv6 by the address it carries', () => {
    expect(isBlockedIp('2002:7f00:0001::1')).toBe(!process.env.VEYRA_ALLOW_LOCALHOST); // 6to4 → 127.0.0.1
    expect(isBlockedIp('2002:0a00:0001::1')).toBe(true); // 6to4 → 10.0.0.1
    expect(isBlockedIp('64:ff9b::7f00:1')).toBe(!process.env.VEYRA_ALLOW_LOCALHOST); // NAT64 → 127.0.0.1
    expect(isBlockedIp('2002:5db8:d822::1')).toBe(false); // 6to4 → 93.184.216.34
  });

  it('accepts compressed and bracketed IPv6 spellings', () => {
    expect(isBlockedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
    expect(isBlockedIp('fc00::1')).toBe(true);
    expect(isBlockedIp('FE80::1')).toBe(true);
  });

  it('treats unparseable input as blocked (fail closed)', () => {
    expect(isBlockedIp('not-an-ip')).toBe(true);
    expect(isBlockedIp('')).toBe(true);
  });
});

describe('assertUrlSafe', () => {
  it('rejects non-http(s) schemes', async () => {
    for (const url of ['file:///etc/passwd', 'ftp://example.com/x', 'gopher://example.com', 'javascript:alert(1)']) {
      const res = await assertUrlSafe(url);
      expect(res.ok, url).toBe(false);
      expect(res.error).toMatch(/scheme|http/i);
    }
  });

  it('rejects literal private and metadata IPs', async () => {
    for (const url of [
      'http://127.0.0.1/',
      'http://10.0.0.5/admin',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
    ]) {
      const res = await assertUrlSafe(url);
      expect(res.ok, url).toBe(false);
    }
  });

  it('rejects blocked cloud-metadata hostnames', async () => {
    expect(BLOCKED_HOSTNAMES.size).toBeGreaterThan(0);
    for (const host of Array.from(BLOCKED_HOSTNAMES).slice(0, 3)) {
      const res = await assertUrlSafe(`http://${host}/latest/meta-data/`);
      expect(res.ok, host).toBe(false);
    }
  });

  it('rejects non-standard ports in production mode', async () => {
    const res = await assertUrlSafe('https://example.com:8443/x');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/port/i);
  });

  it('allows standard ports on a literal public IP', async () => {
    // IP literals are checked without DNS, so this is deterministic offline too.
    expect((await assertUrlSafe('https://93.184.216.34/x')).ok).toBe(true);
    expect((await assertUrlSafe('http://93.184.216.34/x')).ok).toBe(true);
    expect((await assertUrlSafe('https://93.184.216.34:443/x')).ok).toBe(true);
  });

  it('rejects non-standard ports on a literal public IP', async () => {
    const res = await assertUrlSafe('https://93.184.216.34:8443/x');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/port/i);
  });

  it('reports DNS failures honestly instead of allowing the request', async () => {
    const res = await assertUrlSafe('https://veyra-nonexistent-host-9f3a2b.invalid/');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/dns|resolve/i);
  });

  it('resolves a real hostname when DNS is reachable', async () => {
    const res = await assertUrlSafe('https://example.com/x');
    if (!res.ok && /dns|resolve/i.test(res.error || '')) {
      // Sandboxes without outbound DNS cannot exercise this path; say so rather
      // than pretending the policy allowed it.
      console.warn(`    (skipped: DNS unavailable in this environment — ${res.error})`);
      return;
    }
    expect(res.ok).toBe(true);
  });

  it('allows loopback only when the development escape hatch is set', async () => {
    delete process.env[ALLOW];
    expect((await assertUrlSafe('http://127.0.0.1:3100/')).ok).toBe(false);

    process.env[ALLOW] = '1';
    const res = await assertUrlSafe('http://127.0.0.1:3100/');
    expect(res.ok).toBe(true);
  });

  it('still refuses private ranges even with the localhost escape hatch', async () => {
    process.env[ALLOW] = '1';
    expect((await assertUrlSafe('http://10.0.0.5/')).ok).toBe(false);
    expect((await assertUrlSafe('http://192.168.1.1/')).ok).toBe(false);
  });
});
