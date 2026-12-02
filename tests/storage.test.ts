/**
 * Object-store contract on the LOCAL backend — the one `npm test` can always
 * exercise offline. It pins the guarantees every caller depends on regardless of
 * backend: keys are validated against traversal, put/get/delete round-trip,
 * deletePrefix removes a whole subtree and is idempotent, probeObjectStore proves
 * the store works, and backend selection follows the environment.
 *
 * The Supabase (remote) backend is covered by tests/storage-remote.it.test.ts,
 * which skips without credentials.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENV = [
  'VEYRA_STORAGE_DIR',
  'VEYRA_WRITABLE_DIR',
  'VEYRA_OBJECT_STORE',
  'SUPABASE_STORAGE_BUCKET',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'VERCEL',
];
const saved: Record<string, string | undefined> = {};
let tmpDir: string;

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyra-storage-'));
});

afterEach(async () => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  // Force the local backend for every test unless one opts into remote.
  delete process.env.VEYRA_OBJECT_STORE;
  delete process.env.SUPABASE_STORAGE_BUCKET;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.VEYRA_STORAGE_DIR = path.join(tmpDir, 'storage');
  const { resetObjectStore } = await import('@/lib/storage');
  resetObjectStore();
});

afterAll(async () => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await fs.rm(tmpDir, { recursive: true, force: true });
});

async function storage() {
  process.env.VEYRA_STORAGE_DIR = path.join(tmpDir, 'storage');
  return import('@/lib/storage');
}

describe('object store — local backend', () => {
  it('defaults to the local backend and reports itself honestly', async () => {
    const s = await storage();
    expect(s.objectStoreBackend()).toBe('local');
    expect(s.objectStoreIsRemote()).toBe(false);
    const info = s.storageInfo();
    expect(info).toMatchObject({ backend: 'local', remote: false });
    expect(info.detail).toContain('backend=local');
    expect(info.root).toContain('storage');
  });

  it('round-trips bytes and infers a content type from the key', async () => {
    const s = await storage();
    const key = s.screenshotKey('scan-1', 'task-1', 'png');
    expect(key).toBe('screenshots/scan-1/task-1.png');
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await s.putObject(key, buf);
    const read = await s.getObject(key);
    expect(read).not.toBeNull();
    expect(read!.equals(buf)).toBe(true);
    expect(s.contentTypeFor(key)).toBe('image/png');
    expect(s.contentTypeFor('exports/x.zip')).toBe('application/zip');
    expect(s.contentTypeFor('exports/report.pdf')).toBe('application/pdf');
    expect(s.contentTypeFor('no-extension')).toBe('application/octet-stream');
  });

  it('returns null for a missing object and deletes idempotently', async () => {
    const s = await storage();
    expect(await s.getObject('does/not/exist.png')).toBeNull();
    await s.putObject('tmp/x.txt', Buffer.from('hi'));
    await s.deleteObject('tmp/x.txt');
    expect(await s.getObject('tmp/x.txt')).toBeNull();
    // Deleting again must not throw — retention purge and project delete repeat.
    await expect(s.deleteObject('tmp/x.txt')).resolves.toBeUndefined();
  });

  it('checksums content so a probe can verify a round-trip', async () => {
    const s = await storage();
    const a = Buffer.from('same-bytes');
    expect(s.checksum(a)).toBe(s.checksum(Buffer.from('same-bytes')));
    expect(s.checksum(a)).not.toBe(s.checksum(Buffer.from('other-bytes')));
    expect(s.checksum(a)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects unsafe keys rather than letting them escape the root', async () => {
    const s = await storage();
    const buf = Buffer.from('x');
    await expect(s.putObject('', buf)).rejects.toThrow(/must not be empty/i);
    await expect(s.putObject('/etc/passwd', buf)).rejects.toThrow(/must be relative/i);
    await expect(s.putObject('../../secret.png', buf)).rejects.toThrow(/must not traverse/i);
    await expect(s.putObject('a/../../b.png', buf)).rejects.toThrow(/must not traverse/i);
    // Reads and deletes validate too, so a poisoned stored key cannot traverse.
    await expect(s.getObject('../../secret')).rejects.toThrow(/must not traverse/i);
    await expect(s.deleteObject('/abs/path')).rejects.toThrow(/must be relative/i);
  });

  it('deletes a whole prefix subtree and reports the count', async () => {
    const s = await storage();
    await s.putObject('screenshots/scan-A/t1.png', Buffer.from('1'));
    await s.putObject('screenshots/scan-A/t2.png', Buffer.from('2'));
    await s.putObject('screenshots/scan-A/nested/t3.png', Buffer.from('3'));
    await s.putObject('screenshots/scan-B/t1.png', Buffer.from('4'));
    await s.putObject('exports/report.pdf', Buffer.from('5'));

    const removed = await s.deletePrefix('screenshots/scan-A');
    expect(removed).toBe(3);
    expect(await s.getObject('screenshots/scan-A/t1.png')).toBeNull();
    expect(await s.getObject('screenshots/scan-A/nested/t3.png')).toBeNull();
    // Siblings outside the prefix survive.
    expect(await s.getObject('screenshots/scan-B/t1.png')).not.toBeNull();
    expect(await s.getObject('exports/report.pdf')).not.toBeNull();

    // Idempotent: deleting the same prefix again removes nothing and throws not.
    await expect(s.deletePrefix('screenshots/scan-A')).resolves.toBe(0);
    // A trailing slash is tolerated.
    await expect(s.deletePrefix('screenshots/scan-B/')).resolves.toBe(1);
  });

  it('probeObjectStore writes, reads back, verifies and cleans up', async () => {
    const s = await storage();
    const probe = await s.probeObjectStore();
    expect(probe.ok).toBe(true);
    expect(probe.detail).toContain('probe=verified');
    expect(probe.ms).toBeGreaterThanOrEqual(0);
    // The probe must not leave a residue behind.
    const leftovers = await fs.readdir(path.join(tmpDir, 'storage', '.health')).catch(() => [] as string[]);
    expect(leftovers).toEqual([]);
  });

  it('honours an explicit VEYRA_OBJECT_STORE=local even with a bucket set', async () => {
    const s = await storage();
    process.env.SUPABASE_STORAGE_BUCKET = 'veyra-artefacts';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    // Auto-detection would pick supabase…
    expect(s.objectStoreBackend()).toBe('supabase');
    // …but an operator can force local (e.g. Supabase for the DB, disk for bytes).
    process.env.VEYRA_OBJECT_STORE = 'local';
    expect(s.objectStoreBackend()).toBe('local');
    process.env.VEYRA_OBJECT_STORE = 'supabase';
    expect(s.objectStoreBackend()).toBe('supabase');
  });

  it('selects the remote backend when Supabase service credentials are present, defaulting to the migration bucket', async () => {
    const s = await storage();
    expect(s.remoteObjectStoreConfigured()).toBe(false);
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    expect(s.remoteObjectStoreConfigured()).toBe(false); // no service key
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    expect(s.remoteObjectStoreConfigured()).toBe(true); // bucket defaults to veyra-artefacts
    expect(s.objectStoreBackend()).toBe('supabase');
    expect(s.storageBucket()).toBe('veyra-artefacts');
  });

  it('an explicit SUPABASE_STORAGE_BUCKET overrides the default', async () => {
    const s = await storage();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'custom-bucket';
    expect(s.storageBucket()).toBe('custom-bucket');
  });

  it('VEYRA_OBJECT_STORE=local forces local disk even with Supabase fully configured', async () => {
    const s = await storage();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    process.env.VEYRA_OBJECT_STORE = 'local';
    expect(s.objectStoreBackend()).toBe('local');
    expect(s.objectStoreIsRemote()).toBe(false);
  });
});
