/**
 * Minimal .env loader for the standalone scripts and worker.
 * Node's --env-file is not used so the same behaviour applies under `tsx`.
 * Existing process.env values always win.
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

export function loadEnv(cwd = process.cwd()): string[] {
  const loaded: string[] = [];
  for (const file of ['.env.local', '.env.development.local', '.env']) {
    const full = path.join(cwd, file);
    if (!existsSync(full)) continue;
    for (const rawLine of readFileSync(full, 'utf8').split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const key = line
        .slice(0, eq)
        .trim()
        .replace(/^export\s+/, '');
      let value = line.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
        loaded.push(`${file}:${key}`);
      }
    }
  }
  return loaded;
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) {
    throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  }
  return v.trim();
}

export function optionalEnv(name: string, fallback = ''): string {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : fallback;
}
