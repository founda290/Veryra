// Object storage for captures, previews, thumbnails and exports.
//
// Two backends, one contract:
//   • local     — the filesystem under VEYRA_STORAGE_DIR (default .data/storage,
//                 or /tmp/veyra/storage on a serverless host where the working
//                 directory is read-only).
//   • supabase  — a private Supabase Storage bucket (default name
//                 `veyra-artefacts`, created by supabase/migrations/0003).
//
// The remote backend exists because local disk does not survive a serverless
// instance and is not shared between replicas: without it, a Vercel deployment
// writes artefacts into per-instance /tmp and loses them (ROADMAP.md item 5,
// DEPLOYMENT.md §5.2). `objectStoreBackend()` picks one; `VEYRA_OBJECT_STORE`
// overrides the choice explicitly.
//
// Bytes are never public. The bucket is private and has no storage policies, so
// even a valid publishable key cannot read an object directly — every read goes
// through an API route that checks ownership first.
//
// Keys are internal, but every access is validated: no empty keys, no absolute
// paths, no `..` segments. On the local backend the resolved path is additionally
// confined to the storage root, so a poisoned key can never escape it.
import { promises as fs } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { writableDir } from './runtime';
import crypto from 'node:crypto';

export type ObjectStoreBackend = 'local' | 'supabase';

export const DEFAULT_BUCKET = 'veyra-artefacts';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  pdf: 'application/pdf',
  zip: 'application/zip',
  json: 'application/json',
  css: 'text/css',
  md: 'text/markdown',
  html: 'text/html',
  txt: 'text/plain',
};

/** Content type inferred from the key's extension; `application/octet-stream` when unknown. */
export function contentTypeFor(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

// ---------------------------------------------------------------- backend

/**
 * The bucket artefacts go to. An explicit `SUPABASE_STORAGE_BUCKET` wins;
 * otherwise the migration-created default bucket is assumed whenever Supabase
 * service credentials are present, so a deployment with a configured database
 * persists artefacts durably without extra setup. `VEYRA_OBJECT_STORE=local`
 * still forces local disk (see `objectStoreBackend`).
 */
export function storageBucket(): string {
  const explicit = (process.env.SUPABASE_STORAGE_BUCKET || '').trim();
  if (explicit) return explicit;
  const hasServiceCredentials = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  return hasServiceCredentials ? DEFAULT_BUCKET : '';
}

/** True when a Supabase project *and* a bucket name are configured. */
export function remoteObjectStoreConfigured(): boolean {
  // Env is read directly rather than via lib/supabase/server.ts: that module
  // imports next/headers, which the worker and the CLI scripts do not have.
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && storageBucket());
}

/**
 * Which backend object bytes go to. `VEYRA_OBJECT_STORE` wins when set (so an
 * operator can force local disk on a machine that has Supabase configured for
 * the database only); otherwise the presence of a bucket decides.
 */
export function objectStoreBackend(): ObjectStoreBackend {
  const forced = (process.env.VEYRA_OBJECT_STORE || '').trim().toLowerCase();
  if (forced === 'supabase' || forced === 'remote') return 'supabase';
  if (forced === 'local' || forced === 'fs' || forced === 'disk') return 'local';
  return remoteObjectStoreConfigured() ? 'supabase' : 'local';
}

/** True when artefacts outlive this instance — the fact `runtime.ts` warns about. */
export function objectStoreIsRemote(): boolean {
  return objectStoreBackend() === 'supabase';
}

export function storageRoot(): string {
  return process.env.VEYRA_STORAGE_DIR || path.join(writableDir(), 'storage');
}

/** What the object store is, for /api/health, /api/meta and the settings page. */
export function storageInfo(): { backend: ObjectStoreBackend; remote: boolean; bucket?: string; root?: string; detail: string } {
  const backend = objectStoreBackend();
  if (backend === 'supabase') {
    const bucket = storageBucket();
    return { backend, remote: true, bucket, detail: `backend=supabase bucket=${bucket}` };
  }
  const root = storageRoot();
  return { backend, remote: false, root, detail: `backend=local root=${root}` };
}

// ---------------------------------------------------------------- key safety

/** Reject the key shapes that could escape a bucket prefix or the storage root. */
function assertSafeKey(key: string): string {
  const clean = String(key || '').trim();
  if (!clean) throw new Error('Storage key must not be empty');
  if (path.isAbsolute(clean)) throw new Error(`Storage key must be relative: ${clean.slice(0, 80)}`);
  if (clean.split('/').some((segment) => segment === '..')) throw new Error(`Storage key must not traverse: ${clean.slice(0, 80)}`);
  return clean;
}

/** Resolve a key inside the local storage root, refusing traversal. */
function resolveKey(key: string): string {
  const clean = assertSafeKey(key);
  const root = storageRoot();
  const full = path.resolve(root, clean);
  const relative = path.relative(root, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Storage key escapes the storage root: ${clean.slice(0, 80)}`);
  }
  return full;
}

// ------------------------------------------------------------ supabase client

async function buildStorageClient() {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage.from(storageBucket());
}
type StorageBucketClient = Awaited<ReturnType<typeof buildStorageClient>>;

let bucketClient: { key: string; client: StorageBucketClient } | null = null;

async function bucket(): Promise<StorageBucketClient> {
  const key = `${process.env.NEXT_PUBLIC_SUPABASE_URL}|${storageBucket()}`;
  if (bucketClient && bucketClient.key === key) return bucketClient.client;
  const client = await buildStorageClient();
  bucketClient = { key, client };
  return client;
}

/** Reset the memoised bucket client (tests swap credentials and buckets). */
export function resetObjectStore(): void {
  bucketClient = null;
}

function storageError(op: string, key: string, error: { message?: string; statusCode?: string | number } | null): Error {
  const status = error?.statusCode ? ` (status ${error.statusCode})` : '';
  return new Error(`object store ${op} failed for "${key.slice(0, 120)}"${status}: ${error?.message || 'unknown error'}`);
}

// ---------------------------------------------------------------- operations

export async function putObject(key: string, data: Buffer): Promise<string> {
  if (objectStoreBackend() === 'supabase') {
    const clean = assertSafeKey(key);
    const b = await bucket();
    const { error } = await b.upload(clean, new Uint8Array(data), {
      contentType: contentTypeFor(clean),
      cacheControl: '3600',
      upsert: true, // a re-capture or a re-rendered preview replaces its object
    });
    if (error) throw storageError('put', clean, error);
    return clean;
  }

  const full = resolveKey(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  // Write-then-rename so a reader never sees a half-written object.
  const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, full);
  return key;
}

export async function getObject(key: string): Promise<Buffer | null> {
  if (objectStoreBackend() === 'supabase') {
    const clean = assertSafeKey(key);
    const b = await bucket();
    const { data, error } = await b.download(clean);
    // A missing object is a normal answer (callers branch on null). Anything
    // else — an unreachable bucket, a deleted bucket, a bad key — is a failure
    // and must not be disguised as "not found".
    if (error) {
      const status = String(error.statusCode || '');
      if (status === '404' || status === '400' || /not found|does not exist|object not found/i.test(error.message || '')) return null;
      throw storageError('get', clean, error);
    }
    return Buffer.from(await data!.arrayBuffer());
  }

  // Resolve (and validate) the key OUTSIDE the catch: an unsafe key must throw
  // loudly, never be swallowed into a "not found". Only a genuine ENOENT is a
  // normal null answer; any other I/O error propagates rather than masquerading
  // as a missing object.
  const full = resolveKey(key);
  try {
    // `full` is a runtime path (root comes from VEYRA_STORAGE_DIR), not a
    // build-time constant; resolveKey() confines it to the storage root.
    return await fs.readFile(/* turbopackIgnore: true */ full);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw e;
  }
}

export async function deleteObject(key: string): Promise<void> {
  if (objectStoreBackend() === 'supabase') {
    const clean = assertSafeKey(key);
    const b = await bucket();
    const { error } = await b.remove([clean]);
    // Removing an object that is already gone is not a failure: retention purge
    // and project delete both run repeatedly and must stay idempotent.
    if (error && !/not found|does not exist/i.test(error.message || '')) throw storageError('delete', clean, error);
    return;
  }

  // As in getObject: validate first so an unsafe key throws, then swallow only
  // ENOENT (already gone) — retention purge and project delete are idempotent.
  const full = resolveKey(key);
  try {
    await fs.unlink(full);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e;
  }
}

export function checksum(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function screenshotKey(scanId: string, taskId: string, ext = 'png'): string {
  return `screenshots/${scanId}/${taskId}.${ext}`;
}

/** Supabase caps a single remove() call, so prefixes are deleted in batches. */
const REMOVE_BATCH = 1000;
const LIST_PAGE = 1000;

async function listRemoteRecursive(b: StorageBucketClient, prefix: string): Promise<string[]> {
  const files: string[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await b.list(prefix, { limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw storageError('list', prefix || '(bucket root)', error);
    const entries = data || [];
    for (const entry of entries) {
      const child = prefix ? `${prefix}/${entry.name}` : entry.name;
      // Folders come back with a null id; recurse so nested keys are included.
      if (entry.id) files.push(child);
      else files.push(...(await listRemoteRecursive(b, child)));
    }
    if (entries.length < LIST_PAGE) break;
    offset += LIST_PAGE;
  }
  return files;
}

/**
 * Remove every object whose key starts with a prefix (used when a project or
 * scan is deleted). Returns the number of objects removed.
 */
export async function deletePrefix(prefix: string): Promise<number> {
  const clean = prefix.replace(/\/+$/, '');

  if (objectStoreBackend() === 'supabase') {
    assertSafeKey(clean || 'x');
    const b = await bucket();
    const keys = await listRemoteRecursive(b, clean);
    for (let i = 0; i < keys.length; i += REMOVE_BATCH) {
      const { error } = await b.remove(keys.slice(i, i + REMOVE_BATCH));
      if (error) throw storageError('delete prefix', clean, error);
    }
    return keys.length;
  }

  const root = path.resolve(/* turbopackIgnore: true */ storageRoot());
  const dir = resolveKey(clean || '.');
  let removed = 0;

  async function walk(current: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = (await fs.readdir(current, { withFileTypes: true })) as Dirent[];
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(child);
      else {
        await fs.unlink(child).catch(() => undefined);
        removed++;
      }
    }
    // Never remove the storage root itself.
    if (path.resolve(current) !== root) await fs.rmdir(current).catch(() => undefined);
  }

  await walk(dir);
  return removed;
}

/**
 * Prove the object store works right now: write, read back, verify, delete.
 * Used by /api/health and /api/ready so a missing bucket or an unwritable disk
 * is reported as a failure with the provider's own message instead of surfacing
 * later as a broken capture.
 */
export async function probeObjectStore(): Promise<{ ok: boolean; detail: string; ms: number }> {
  const started = Date.now();
  const info = storageInfo();
  const key = `.health/probe-${process.pid}-${Date.now()}.bin`;
  const payload = crypto.randomBytes(64);
  try {
    await putObject(key, payload);
    const read = await getObject(key);
    if (!read) throw new Error('probe object could not be read back');
    if (checksum(read) !== checksum(payload)) throw new Error('probe object content mismatch');
    await deleteObject(key);
    return { ok: true, detail: `${info.detail} probe=verified`, ms: Date.now() - started };
  } catch (e) {
    await deleteObject(key).catch(() => undefined);
    return {
      ok: false,
      detail: `${info.detail} probe=failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400),
      ms: Date.now() - started,
    };
  }
}
