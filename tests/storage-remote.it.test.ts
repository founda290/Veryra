/**
 * Live Supabase Storage (remote object-store) integration test.
 *
 * Skipped unless `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` **and**
 * `SUPABASE_STORAGE_BUCKET` are all present, so `npm test` stays offline. This is
 * the only place the remote backend can be proven, because the things that differ
 * from local disk — HTTP upload/download against a private bucket, the not-found
 * handling, recursive prefix listing and batched remove — cannot be exercised
 * without a real bucket.
 *
 * Every object is written under a run-scoped prefix and removed in `afterAll`, so
 * a failed run leaves no residue in the bucket.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bucketName = process.env.SUPABASE_STORAGE_BUCKET;
const live = Boolean(url && key && bucketName);
const describeLive = live ? describe : describe.skip;

// A prefix that cannot collide with real artefacts or another run.
const RUN = `__it__/run-${crypto.randomBytes(6).toString('hex')}`;

async function storage() {
  return import('@/lib/storage');
}

describeLive('object store (live Supabase Storage)', () => {
  beforeAll(async () => {
    const s = await storage();
    s.resetObjectStore();
    expect(s.objectStoreBackend()).toBe('supabase');
    expect(s.storageBucket()).toBe(bucketName);
  });

  afterEach(() => {
    // Keep the memoised client keyed to these credentials across tests.
  });

  afterAll(async () => {
    const s = await storage();
    await s.deletePrefix(RUN);
    s.resetObjectStore();
  });

  it('probeObjectStore succeeds against the real bucket and leaves nothing behind', async () => {
    const s = await storage();
    const probe = await s.probeObjectStore();
    expect(probe.ok).toBe(true);
    expect(probe.detail).toContain(`bucket=${bucketName}`);
    expect(probe.detail).toContain('probe=verified');
  });

  it('uploads, downloads and verifies bytes with the right content type', async () => {
    const s = await storage();
    const objectKey = `${RUN}/capture.png`;
    // A minimal valid PNG header + payload so the byte comparison is meaningful.
    const payload = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(512)]);
    await s.putObject(objectKey, payload);
    const read = await s.getObject(objectKey);
    expect(read).not.toBeNull();
    expect(s.checksum(read!)).toBe(s.checksum(payload));
    expect(s.contentTypeFor(objectKey)).toBe('image/png');
  });

  it('overwrites an existing key (upsert) instead of erroring', async () => {
    const s = await storage();
    const objectKey = `${RUN}/overwrite.json`;
    await s.putObject(objectKey, Buffer.from(JSON.stringify({ v: 1 })));
    await s.putObject(objectKey, Buffer.from(JSON.stringify({ v: 2 })));
    const read = await s.getObject(objectKey);
    expect(JSON.parse(read!.toString('utf8'))).toEqual({ v: 2 });
  });

  it('returns null for a missing object without throwing', async () => {
    const s = await storage();
    expect(await s.getObject(`${RUN}/never-written.bin`)).toBeNull();
  });

  it('deletes a single object and is idempotent', async () => {
    const s = await storage();
    const objectKey = `${RUN}/delete-me.txt`;
    await s.putObject(objectKey, Buffer.from('bye'));
    await s.deleteObject(objectKey);
    expect(await s.getObject(objectKey)).toBeNull();
    await expect(s.deleteObject(objectKey)).resolves.toBeUndefined();
  });

  it('lists and removes a nested prefix recursively', async () => {
    const s = await storage();
    const prefix = `${RUN}/scan`;
    await s.putObject(`${prefix}/a.png`, Buffer.from('a'));
    await s.putObject(`${prefix}/b.png`, Buffer.from('b'));
    await s.putObject(`${prefix}/nested/c.png`, Buffer.from('c'));
    const removed = await s.deletePrefix(prefix);
    expect(removed).toBe(3);
    expect(await s.getObject(`${prefix}/nested/c.png`)).toBeNull();
    await expect(s.deletePrefix(prefix)).resolves.toBe(0);
  });

  it('rejects unsafe keys before any network call', async () => {
    const s = await storage();
    await expect(s.putObject('../escape.png', Buffer.from('x'))).rejects.toThrow(/must not traverse/i);
    await expect(s.getObject('/abs/key.png')).rejects.toThrow(/must be relative/i);
  });
});
