/**
 * Host/runtime detection: the facts that decide where Veyra may write, whether
 * that storage outlives the process, and whether a browser can run at all.
 * These are the guarantees a serverless deploy depends on, so they are pinned.
 */
import { describe, expect, it, afterEach } from 'vitest';

const KEYS = ['VERCEL', 'VERCEL_ENV', 'VEYRA_SERVERLESS', 'VEYRA_WRITABLE_DIR', 'VEYRA_STORAGE_DIR', 'VEYRA_DATA_FILE'];
const saved: Record<string, string | undefined> = {};

function reset() {
  for (const k of KEYS) saved[k] = process.env[k];
}
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
reset();

async function runtime() {
  const mod = await import('@/lib/runtime');
  return mod;
}

describe('serverless detection', () => {
  it('is false on a plain node host', async () => {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.VEYRA_SERVERLESS;
    const r = await runtime();
    expect(r.isVercel()).toBe(false);
    expect(r.isServerless()).toBe(false);
    expect(r.hostInfo('file').platform).toBe('node');
    expect(r.hostInfo('file').browserPossibleOnHost).toBe(true);
  });

  it('is true on Vercel (VERCEL=1 or VERCEL_ENV)', async () => {
    delete process.env.VEYRA_SERVERLESS;
    process.env.VERCEL = '1';
    let r = await runtime();
    expect(r.isVercel()).toBe(true);
    expect(r.isServerless()).toBe(true);
    expect(r.hostInfo('file').platform).toBe('vercel');

    delete process.env.VERCEL;
    process.env.VERCEL_ENV = 'production';
    r = await runtime();
    expect(r.isVercel()).toBe(true);
  });

  it('is true for any platform forced with VEYRA_SERVERLESS=1', async () => {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    process.env.VEYRA_SERVERLESS = '1';
    const r = await runtime();
    expect(r.isVercel()).toBe(false);
    expect(r.isServerless()).toBe(true);
    expect(r.hostInfo('file').platform).toBe('serverless');
  });
});

describe('writable directory', () => {
  it('is .data under the working directory on a normal host', async () => {
    delete process.env.VERCEL;
    delete process.env.VEYRA_SERVERLESS;
    delete process.env.VEYRA_WRITABLE_DIR;
    const r = await runtime();
    expect(r.writableDir()).toBe(`${process.cwd()}/.data`);
  });

  it('moves to /tmp on a serverless host, where cwd is read-only', async () => {
    process.env.VERCEL = '1';
    delete process.env.VEYRA_WRITABLE_DIR;
    const r = await runtime();
    expect(r.writableDir()).toBe('/tmp/veyra');
  });

  it('honours an explicit VEYRA_WRITABLE_DIR (mounted volume)', async () => {
    process.env.VERCEL = '1';
    process.env.VEYRA_WRITABLE_DIR = '/var/lib/veyra';
    const r = await runtime();
    expect(r.writableDir()).toBe('/var/lib/veyra');
  });

  it('is what the store and object storage actually default to', async () => {
    process.env.VERCEL = '1';
    delete process.env.VEYRA_WRITABLE_DIR;
    delete process.env.VEYRA_DATA_FILE;
    delete process.env.VEYRA_STORAGE_DIR;
    const { storageRoot } = await import('@/lib/storage');
    expect(storageRoot()).toBe('/tmp/veyra/storage');

    delete process.env.VERCEL;
    expect(storageRoot()).toBe(`${process.cwd()}/.data/storage`);
  });
});

describe('honest warnings', () => {
  it('says nothing on a host with a real disk', async () => {
    delete process.env.VERCEL;
    delete process.env.VEYRA_SERVERLESS;
    const r = await runtime();
    expect(r.persistenceWarnings({ storeBackend: 'file', objectStoreRemote: false })).toEqual([]);
    expect(r.hostInfo('file').warnings).toEqual([]);
  });

  it('names ephemeral data, ephemeral artefacts and the missing browser on Vercel', async () => {
    process.env.VERCEL = '1';
    const r = await runtime();
    const host = r.hostInfo('file');
    expect(host.ephemeralArtefacts).toBe(true);
    expect(host.ephemeralDatabase).toBe(true);
    expect(host.browserPossibleOnHost).toBe(false);
    expect(host.warnings.some((w) => /ephemeral/i.test(w) && /file store/i.test(w))).toBe(true);
    expect(host.warnings.some((w) => /object store|remote object/i.test(w))).toBe(true);
    expect(host.warnings.some((w) => /worker/i.test(w))).toBe(true);
    expect(r.NO_BROWSER_MESSAGE).toMatch(/browser-worker/i);
  });

  it('still warns about artefacts when Postgres is configured', async () => {
    process.env.VERCEL = '1';
    const r = await runtime();
    const host = r.hostInfo('postgres');
    expect(host.ephemeralDatabase).toBe(false);
    expect(host.ephemeralArtefacts).toBe(true);
    expect(host.warnings.some((w) => /file store/i.test(w))).toBe(false);
    expect(host.warnings.some((w) => /local disk/i.test(w))).toBe(true);
  });

  it('drops the browser warning once worker auto-dispatch is configured', async () => {
    process.env.VERCEL = '1';
    process.env.GITHUB_WORKER_TOKEN = 'test-token';
    process.env.GITHUB_WORKER_REPO = 'founda290/Veryra';
    const r = await runtime();
    const host = r.hostInfo('postgres', true, true);
    expect(host.warnings.some((w) => /GITHUB_WORKER_TOKEN|serverless functions cannot run/i.test(w))).toBe(false);
    expect(host.warnings).toEqual([]);
    delete process.env.GITHUB_WORKER_TOKEN;
    delete process.env.GITHUB_WORKER_REPO;
    // Without the flag the honest instruction is kept.
    const undismised = r.hostInfo('postgres', true);
    expect(undismised.warnings).toEqual([r.NO_BROWSER_MESSAGE]);
  });

  it('clears the artefact warning once a remote object store is configured', async () => {
    process.env.VERCEL = '1';
    const r = await runtime();
    // Postgres + a remote object store: nothing about persistence is ephemeral
    // any more. The only honest warning left is the missing browser.
    const host = r.hostInfo('postgres', true);
    expect(host.ephemeralDatabase).toBe(false);
    expect(host.ephemeralArtefacts).toBe(false);
    expect(host.warnings.some((w) => /local disk|remote object store/i.test(w))).toBe(false);
    expect(host.warnings).toEqual([r.NO_BROWSER_MESSAGE]);
    // A remote object store on the file backend still warns about the database.
    const fileHost = r.hostInfo('file', true);
    expect(fileHost.ephemeralArtefacts).toBe(false);
    expect(fileHost.ephemeralDatabase).toBe(true);
    expect(fileHost.warnings.some((w) => /file store/i.test(w))).toBe(true);
  });
});

describe('browser module refuses a serverless host before importing an engine', () => {
  it('probeEngines reports every engine unavailable with the real reason', async () => {
    process.env.VERCEL = '1';
    const { probeEngines } = await import('@/lib/browser');
    const probes = await probeEngines();
    expect(probes.map((p) => p.engine)).toEqual(['chromium', 'firefox', 'webkit']);
    expect(probes.every((p) => p.available === false)).toBe(true);
    expect(probes[0].detail).toMatch(/cannot run one/i);
    delete process.env.VERCEL;
  });
});
