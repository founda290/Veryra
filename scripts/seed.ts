/**
 * Seed a working project so the UI has something to show immediately.
 *
 * Nothing here is simulated: the project row is real, and when --url is given a
 * real scan is queued (discovery + browser capture + section extraction + audit)
 * exactly as the API would do it. Without --url you get an empty project and an
 * honest message about what is missing.
 *
 * Usage:
 *   npm run db:seed                                  # create the demo project
 *   npm run db:seed -- --url https://example.com     # create + queue a real scan
 *   npm run db:seed -- --reset                       # wipe the file store first
 *   npm run db:seed -- --name "Client site"          # custom project name
 */
import type { Store } from '../src/lib/store';
import { loadEnv } from './lib/env';

const loaded = loadEnv();
if (loaded.length)
  console.log(`env: loaded ${loaded.length} variable(s) from ${[...new Set(loaded.map((l) => l.split(':')[0]))].join(', ')}`);

async function main() {
  const args = process.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const url = get('--url');
  const name = get('--name') || 'Veyra demo project';
  const description = get('--description') || 'Seeded by scripts/seed.ts — replace with a real target site.';

  const { getStore, resetStore, supabaseConfigured } = await import('../src/lib/store');
  const { LOCAL_USER_ID, localUserEmail, localAuthAllowed, supabaseAuthConfigured } = await import('../src/lib/auth');

  if (args.includes('--reset')) {
    if (supabaseConfigured()) {
      throw new Error(
        '--reset is refused while the Postgres store is configured: it would wipe real data. Drop and re-apply migrations instead.',
      );
    }
    resetStore();
    const { promises: fs } = await import('node:fs');
    const path = await import('node:path');
    const file = path.join(process.cwd(), '.data', 'veyra.json');
    await fs.rm(file, { force: true });
    console.log('reset: removed .data/veyra.json');
  }

  const store = getStore();
  console.log(`store: ${store.backend}${supabaseConfigured() ? ' (Supabase service role)' : ' (local file at .data/veyra.json)'}`);

  // Ownership: Supabase users are created through Auth, so seeding can only own
  // records for the local development identity. Say so rather than guessing.
  if (supabaseAuthConfigured()) {
    console.log(`
Supabase Auth is configured. Seeded rows need a real user id, so pass one:

  npm run db:seed -- --owner <supabase-user-uuid> --url https://example.com

Find it in the Supabase dashboard (Authentication → Users) or with:
  select id, email from auth.users;
`);
    const owner = get('--owner');
    if (!owner) process.exit(1);
    await seed(store, owner, name, description, url);
    return;
  }

  if (!localAuthAllowed()) {
    console.error('Local authentication is disabled and Supabase is not configured, so there is no identity to own seeded rows.');
    console.error('Set VEYRA_ALLOW_LOCAL_AUTH=1 for development, or configure Supabase and pass --owner <user-uuid>.');
    process.exit(1);
  }

  console.log(`identity: local mode (${LOCAL_USER_ID} · ${localUserEmail()})`);
  await seed(store, LOCAL_USER_ID, name, description, url);
}

async function seed(store: Store, ownerId: string, name: string, description: string, url?: string) {
  const { uid, nowIso } = await import('../src/lib/store');
  const project = await store.createProject({
    id: uid(),
    ownerId,
    name,
    description,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  console.log(`\ncreated project ${project.id}\n  name: ${project.name}`);

  if (!url) {
    console.log(`
No URL given, so nothing has been scanned — the project is genuinely empty.
Queue a real scan with:

  npm run db:seed -- --url https://example.com
  # or from the UI: Dashboard → New scan

Requirements for a scan to succeed here:
  · a public http(s) URL (private/loopback addresses are blocked by the SSRF policy)
  · a launchable browser — see BROWSER-ENGINE.md; in this sandbox that means
    @sparticuz/chromium with LD_LIBRARY_PATH pointing at the stub NSS libraries
  · scanning localhost fixtures needs VEYRA_ALLOW_LOCALHOST=1 (development only)
`);
    return;
  }

  const { startScan } = await import('../src/lib/scanner');
  const result = await startScan({ ownerId, projectId: project.id, url, config: { maxPages: 5, maxDepth: 1 } });
  if (!result.ok) {
    console.error(`\nscan refused (${result.code}): ${result.error}`);
    console.error('The project was created; fix the URL or the browser environment and scan again from the UI.');
    process.exit(1);
  }
  console.log(
    `\nqueued scan ${result.scan.id}\n  url: ${result.scan.sourceUrl}\n  mode: ${result.scan.config.mode} · ${result.scan.config.devices.length} device(s) · ${result.scan.config.engines.join(', ')}`,
  );
  console.log(
    `\nFollow progress:\n  open /projects/${project.id}/scan?scanId=${result.scan.id}\n  or poll GET /api/scans/${result.scan.id}\n  or run: npm run smoke -- --url ${url}`,
  );
}

main().catch((e) => {
  console.error(`\nseed failed: ${e instanceof Error ? e.stack || e.message : String(e)}`);
  process.exit(1);
});
