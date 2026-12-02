/**
 * Engine availability probe for operator scripts and CI.
 *
 * Prints one line per configured engine — `available` plus the honest reason
 * when it is not — and exits non-zero only when Chromium itself cannot launch,
 * since Chromium is the baseline every capture and preview depends on.
 * Firefox/WebKit report `available: false` until a worker with the Playwright
 * builds runs them (BROWSER-ENGINE.md §12).
 */
import { probeEngines, closeBrowser } from '../src/lib/browser';

async function main() {
  const engines = await probeEngines();
  let chromiumOk = false;
  for (const e of engines) {
    const line = `${e.engine}: ${e.available ? 'available' : 'unavailable'}${e.detail ? ` — ${e.detail}` : ''}`;
    console.log(line);
    if (e.engine === 'chromium' && e.available) chromiumOk = true;
  }
  await closeBrowser().catch(() => undefined);
  if (!chromiumOk) {
    console.error('Chromium is not launchable on this host — capture, preview and comparison jobs would fail.');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
