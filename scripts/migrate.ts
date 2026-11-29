/**
 * Apply supabase/migrations/*.sql to a Postgres database.
 *
 * Two supported paths, in order of preference:
 *   1. SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF → Supabase Management API
 *      (no extra dependencies; runs the SQL as the project owner).
 *   2. DATABASE_URL → the `psql` CLI, if installed.
 *
 * Migrations are idempotent (`create table if not exists`, `drop policy if exists`),
 * so re-running is safe. A `schema_migrations` table records what was applied.
 *
 * Usage:
 *   npm run db:migrate                     # apply all pending migrations
 *   npm run db:migrate -- --status         # show what is applied / pending
 *   npm run db:migrate -- --file 0001      # apply one migration by prefix
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase', 'migrations');

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

async function listMigrations(): Promise<{ file: string; sql: string }[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(MIGRATIONS_DIR);
  } catch {
    throw new Error(`No migrations directory at ${MIGRATIONS_DIR}. Nothing to apply.`);
  }
  const files = entries.filter((f) => f.endsWith('.sql')).sort();
  return Promise.all(files.map(async (file) => ({ file, sql: await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8') })));
}

// ---------------------------------------------------------------- Management API
async function runViaManagementApi(sql: string): Promise<void> {
  const token = env('SUPABASE_ACCESS_TOKEN');
  const ref = env('SUPABASE_PROJECT_REF');
  if (!token || !ref) throw new Error('SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF are required for the Management API path.');
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Management API rejected the migration (HTTP ${res.status}): ${text.slice(0, 600)}`);
  if (text.trim()) console.log(`  ↳ ${text.trim().slice(0, 300)}`);
}

// ----------------------------------------------------------------------- psql
function runViaPsql(sql: string): void {
  const url = env('DATABASE_URL');
  if (!url) throw new Error('DATABASE_URL is required for the psql path.');
  const bin = spawnSync('psql', ['--version']);
  if (bin.error || bin.status !== 0) {
    throw new Error('psql is not installed. Install the PostgreSQL client, or use SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF.');
  }
  const result = spawnSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error(`psql failed: ${(result.stderr || result.stdout || 'unknown error').trim().slice(0, 600)}`);
  }
  if (result.stdout?.trim()) console.log(`  ↳ ${result.stdout.trim().slice(0, 300)}`);
}

async function queryViaManagementApi(sql: string): Promise<unknown[]> {
  const token = env('SUPABASE_ACCESS_TOKEN');
  const ref = env('SUPABASE_PROJECT_REF');
  if (!token || !ref) return [];
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  if (!res.ok) return [];
  const json = await res.json().catch(() => null);
  return Array.isArray(json) ? json : [];
}

function runPsqlQuery(sql: string): string {
  const url = env('DATABASE_URL');
  if (!url) return '';
  const result = spawnSync('psql', [url, '-t', '-A', '-c', sql], { encoding: 'utf8' });
  return result.status === 0 ? (result.stdout || '').trim() : '';
}

async function appliedMigrations(): Promise<string[]> {
  const sql = `select migration from public.schema_migrations order by migration`;
  if (env('SUPABASE_ACCESS_TOKEN') && env('SUPABASE_PROJECT_REF')) {
    const rows = await queryViaManagementApi(sql);
    return rows.map((r) => String((r as { migration?: string }).migration || '')).filter(Boolean);
  }
  if (env('DATABASE_URL')) {
    return runPsqlQuery(sql)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

async function main() {
  const args = process.argv.slice(2);
  const migrations = await listMigrations();
  const useApi = Boolean(env('SUPABASE_ACCESS_TOKEN') && env('SUPABASE_PROJECT_REF'));
  const usePsql = !useApi && Boolean(env('DATABASE_URL'));

  if (!useApi && !usePsql) {
    console.error(`
Veyra migration runner needs a database target. Set one of:

  A) Supabase Management API (recommended for hosted projects)
     export SUPABASE_ACCESS_TOKEN=<personal access token>
     export SUPABASE_PROJECT_REF=<project reference>

  B) Direct Postgres connection
     export DATABASE_URL=postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres
     (requires the psql client on PATH)

Migrations found in ${MIGRATIONS_DIR}:
${migrations.map((m) => `  - ${m.file} (${Math.round(m.sql.length / 1024)} KB)`).join('\n')}

You can also apply them manually: psql "$DATABASE_URL" -f supabase/migrations/0001_init.sql
`);
    process.exit(1);
  }

  const run = useApi ? runViaManagementApi : (sql: string) => Promise.resolve(runViaPsql(sql));
  console.log(`Target: ${useApi ? `Supabase project ${env('SUPABASE_PROJECT_REF')} (Management API)` : 'DATABASE_URL (psql)'}`);

  // Bookkeeping table (idempotent).
  await run(`create table if not exists public.schema_migrations (
    migration text primary key,
    applied_at timestamptz not null default now(),
    bytes integer not null default 0
  );`);

  const done = new Set(await appliedMigrations());

  if (args.includes('--status')) {
    console.log('\nMigration status:');
    for (const m of migrations) console.log(`  ${done.has(m.file) ? '✓ applied ' : '· pending '} ${m.file}`);
    return;
  }

  const only = args.find((a) => a === '--file');
  const filter = only ? args[args.indexOf(only) + 1] : null;
  const selected = filter ? migrations.filter((m) => m.file.includes(filter)) : migrations;
  if (filter && !selected.length) throw new Error(`No migration matches "${filter}".`);

  let applied = 0,
    skipped = 0;
  for (const m of selected) {
    if (done.has(m.file) && !args.includes('--force')) {
      console.log(`· skip    ${m.file} (already applied)`);
      skipped++;
      continue;
    }
    process.stdout.write(`→ apply   ${m.file} … `);
    const started = Date.now();
    await run(m.sql);
    await run(`insert into public.schema_migrations (migration, bytes) values ('${m.file}', ${m.sql.length})
               on conflict (migration) do update set applied_at = now(), bytes = excluded.bytes;`);
    console.log(`ok (${Date.now() - started} ms)`);
    applied++;
  }
  console.log(`\nDone. ${applied} applied, ${skipped} skipped.`);
  console.log('Next: set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY so the app uses the Postgres store.');
}

main().catch((e) => {
  console.error(`\nMigration failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
