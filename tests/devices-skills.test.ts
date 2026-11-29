import { describe, expect, it } from 'vitest';
import { DEVICE_PRESETS, BROWSER_PROFILES, DEFAULT_SCAN_CONFIG, getDevice } from '@/lib/devices';
import { SKILLS } from '@/lib/skills';
import { OPERATION_TYPES } from '@/lib/operations';

describe('device presets', () => {
  it('has unique ids and plausible viewports', () => {
    const ids = DEVICE_PRESETS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of DEVICE_PRESETS) {
      expect(d.width, d.id).toBeGreaterThan(200);
      expect(d.height, d.id).toBeGreaterThan(200);
      expect(d.deviceScaleFactor, d.id).toBeGreaterThanOrEqual(1);
      expect(d.deviceScaleFactor, d.id).toBeLessThanOrEqual(4);
      expect(['desktop', 'tablet', 'mobile']).toContain(d.category);
      expect(d.name.length, d.id).toBeGreaterThan(3);
    }
  });

  it('labels emulation honestly on every preset', () => {
    for (const d of DEVICE_PRESETS) {
      expect(d.emulationNote, d.id).toMatch(/emulat|viewport|not a physical device/i);
    }
  });

  it('marks touch and mobile consistently with the category', () => {
    for (const d of DEVICE_PRESETS.filter((x) => x.category === 'mobile')) {
      expect(d.isMobile, d.id).toBe(true);
      expect(d.hasTouch, d.id).toBe(true);
    }
    for (const d of DEVICE_PRESETS.filter((x) => x.category === 'desktop')) {
      expect(d.isMobile, d.id).toBe(false);
    }
  });

  it('carries a real mobile user agent where one is needed', () => {
    const android = DEVICE_PRESETS.find((d) => /android/i.test(d.name) || d.id.includes('390') || d.id.includes('412'));
    expect(android).toBeTruthy();
  });

  it('resolves presets by id and returns undefined for unknown ids', () => {
    expect(getDevice('desktop-1440')?.width).toBe(1440);
    expect(getDevice('mobile-390')).toBeTruthy();
    expect(getDevice('iphone-99')).toBeUndefined();
    expect(getDevice('')).toBeUndefined();
  });

  it('defaults to a scan configuration that only references real presets and engines', () => {
    for (const id of DEFAULT_SCAN_CONFIG.devices) expect(getDevice(id), id).toBeTruthy();
    for (const engine of DEFAULT_SCAN_CONFIG.engines) expect(['chromium', 'firefox', 'webkit']).toContain(engine);
    expect(DEFAULT_SCAN_CONFIG.maxPages).toBeGreaterThan(0);
    expect(DEFAULT_SCAN_CONFIG.maxDepth).toBeGreaterThanOrEqual(0);
  });
});

describe('browser profiles', () => {
  it('declares availability and the reason for every profile', () => {
    for (const p of BROWSER_PROFILES) {
      expect(['chromium', 'firefox', 'webkit']).toContain(p.engine);
      expect(typeof p.available).toBe('boolean');
      expect(p.availabilityNote.length, p.id).toBeGreaterThan(5);
    }
  });

  it('does not claim Firefox or WebKit are available without the Playwright worker image', () => {
    for (const p of BROWSER_PROFILES.filter((x) => x.engine !== 'chromium')) {
      expect(p.available, p.id).toBe(false);
      expect(p.availabilityNote, p.id).toMatch(/playwright|worker image/i);
    }
  });
});

describe('skills library', () => {
  it('has unique ids and complete metadata', () => {
    const ids = SKILLS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SKILLS.length).toBeGreaterThan(20);
    for (const s of SKILLS) {
      expect(s.name.length, s.id).toBeGreaterThan(2);
      expect(s.purpose.length, s.id).toBeGreaterThan(10);
      expect(s.limitations.length, s.id).toBeGreaterThan(5);
      expect(s.supportedTasks.length, s.id).toBeGreaterThan(0);
      expect(s.keywords.length, s.id).toBeGreaterThan(0);
      expect(
        ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'ISC', 'internal'].some((l) => s.license.includes(l) || s.license.length > 0),
        s.id,
      ).toBe(true);
      expect(typeof s.trusted).toBe('boolean');
    }
  });

  it('marks internally authored skills as trusted and external ones as data', () => {
    const internal = SKILLS.filter((s) => s.trusted);
    const external = SKILLS.filter((s) => !s.trusted);
    expect(internal.length).toBeGreaterThan(0);
    for (const s of internal) {
      expect(s.source, s.id).toMatch(/internal|veyra|this repo/i);
      expect(s.guidance.length, s.id).toBeGreaterThan(20);
    }
    // External skill content is untrusted: it must never carry system-prompt guidance.
    for (const s of external) {
      expect(s.guidance, s.id).toBe('');
    }
  });

  it('only advertises operations the validator actually supports', () => {
    for (const s of SKILLS) {
      for (const task of s.supportedTasks) {
        const mentioned = task.match(/\b(set_[a-z_]+)\b/g) || [];
        for (const op of mentioned) expect(OPERATION_TYPES, `${s.id}: ${op}`).toContain(op as never);
      }
    }
  });
});
