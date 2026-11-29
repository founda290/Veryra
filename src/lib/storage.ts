// Object storage: local filesystem, rooted at VEYRA_STORAGE_DIR (default
// .data/storage, or /tmp/veyra/storage on a serverless host where the working
// directory is read-only). This is the *only* backend implemented — there is no S3/R2/
// Supabase Storage adapter yet, which is why a serverless or multi-replica
// deployment needs one first (ROADMAP.md, DEPLOYMENT.md §13).
// Keys are internal, but every access is confined to the storage root so a
// poisoned key can never read or write outside it.
import { promises as fs } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { writableDir } from './runtime';
import crypto from 'node:crypto';

export function storageRoot(): string {
  return process.env.VEYRA_STORAGE_DIR || path.join(writableDir(), 'storage');
}

/** Resolve a key inside the storage root, refusing traversal and absolute paths. */
function resolveKey(key: string): string {
  const clean = String(key || '').trim();
  if (!clean) throw new Error('Storage key must not be empty');
  if (path.isAbsolute(clean)) throw new Error(`Storage key must be relative: ${clean.slice(0, 80)}`);
  const root = storageRoot();
  const full = path.resolve(root, clean);
  const relative = path.relative(root, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Storage key escapes the storage root: ${clean.slice(0, 80)}`);
  }
  return full;
}

export async function putObject(key: string, data: Buffer): Promise<string> {
  const full = resolveKey(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  // Write-then-rename so a reader never sees a half-written object.
  const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, full);
  return key;
}

export async function getObject(key: string): Promise<Buffer | null> {
  try {
    // Object keys and the storage root are runtime values (VEYRA_STORAGE_DIR),
    // not build-time constants; resolveKey() confines every access to the root.
    // The opt-out stops Turbopack tracing the whole project into the bundle.
    return await fs.readFile(/* turbopackIgnore: true */ resolveKey(key));
  } catch {
    return null;
  }
}

export async function deleteObject(key: string): Promise<void> {
  try {
    await fs.unlink(resolveKey(key));
  } catch {
    /* already gone */
  }
}

export function checksum(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function screenshotKey(scanId: string, taskId: string, ext = 'png'): string {
  return `screenshots/${scanId}/${taskId}.${ext}`;
}

/**
 * Remove every object whose key starts with a prefix (used when a project or
 * scan is deleted). Returns the number of objects removed.
 */
export async function deletePrefix(prefix: string): Promise<number> {
  const root = path.resolve(/* turbopackIgnore: true */ storageRoot());
  const dir = resolveKey(prefix.replace(/\/+$/, '') || '.');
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
