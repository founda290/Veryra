// Device presets and browser profiles — configuration records, not hardcoded logic.
import type { BrowserEngine } from './types';

export interface DevicePreset {
  id: string;
  name: string;
  category: 'desktop' | 'tablet' | 'mobile';
  width: number;
  height: number;
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  userAgent?: string;
  emulationNote: string;
}

export const DEVICE_PRESETS: DevicePreset[] = [
  {
    id: 'desktop-1920',
    name: 'Desktop 1920×1080',
    category: 'desktop',
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    emulationNote: 'Desktop viewport emulation',
  },
  {
    id: 'desktop-1600',
    name: 'Desktop 1600×900',
    category: 'desktop',
    width: 1600,
    height: 900,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    emulationNote: 'Desktop viewport emulation',
  },
  {
    id: 'desktop-1440',
    name: 'Desktop 1440×900',
    category: 'desktop',
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    emulationNote: 'Desktop viewport emulation',
  },
  {
    id: 'desktop-1366',
    name: 'Desktop 1366×768',
    category: 'desktop',
    width: 1366,
    height: 768,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    emulationNote: 'Desktop viewport emulation',
  },
  {
    id: 'desktop-1280',
    name: 'Desktop 1280×800',
    category: 'desktop',
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    emulationNote: 'Desktop viewport emulation',
  },
  {
    id: 'tablet-1024',
    name: 'Tablet 1024×1366',
    category: 'tablet',
    width: 1024,
    height: 1366,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Tablet viewport emulation',
  },
  {
    id: 'tablet-834',
    name: 'Tablet 834×1194',
    category: 'tablet',
    width: 834,
    height: 1194,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Tablet viewport emulation',
  },
  {
    id: 'tablet-768',
    name: 'Tablet 768×1024',
    category: 'tablet',
    width: 768,
    height: 1024,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Tablet viewport emulation',
  },
  {
    id: 'mobile-430',
    name: 'Mobile 430×932',
    category: 'mobile',
    width: 430,
    height: 932,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Mobile viewport emulation — not a physical device',
  },
  {
    id: 'mobile-393',
    name: 'Mobile 393×852',
    category: 'mobile',
    width: 393,
    height: 852,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Mobile viewport emulation — not a physical device',
  },
  {
    id: 'mobile-390',
    name: 'Mobile 390×844',
    category: 'mobile',
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Mobile viewport emulation — not a physical device',
  },
  {
    id: 'mobile-375',
    name: 'Mobile 375×812',
    category: 'mobile',
    width: 375,
    height: 812,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Mobile viewport emulation — not a physical device',
  },
  {
    id: 'mobile-360',
    name: 'Mobile 360×800',
    category: 'mobile',
    width: 360,
    height: 800,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    emulationNote: 'Mobile viewport emulation — not a physical device',
  },
];

export function getDevice(id: string): DevicePreset | undefined {
  return DEVICE_PRESETS.find((d) => d.id === id);
}

export interface BrowserProfile {
  id: string;
  name: string;
  engine: BrowserEngine;
  description: string;
  available: boolean;
  availabilityNote: string;
}

// Availability is probed at runtime (see browser.ts probeEngines). These are the
// configured profiles; the UI always shows the probed status, never a claim.
export const BROWSER_PROFILES: BrowserProfile[] = [
  {
    id: 'chromium-desktop',
    name: 'Desktop Chrome (Chromium)',
    engine: 'chromium',
    description: 'Chromium engine, desktop viewport',
    available: true,
    availabilityNote: 'Probed at runtime',
  },
  {
    id: 'firefox-desktop',
    name: 'Desktop Firefox',
    engine: 'firefox',
    description: 'Firefox engine via Playwright',
    available: false,
    availabilityNote: 'Requires Playwright Firefox build in worker image',
  },
  {
    id: 'webkit-desktop',
    name: 'Desktop Safari-compatible (WebKit)',
    engine: 'webkit',
    description: 'WebKit engine via Playwright',
    available: false,
    availabilityNote: 'Requires Playwright WebKit build in worker image',
  },
  {
    id: 'chromium-android',
    name: 'Android Chrome emulation',
    engine: 'chromium',
    description: 'Chromium with Android mobile emulation',
    available: true,
    availabilityNote: 'Emulation, not a physical device',
  },
  {
    id: 'webkit-ios',
    name: 'iOS Safari-compatible (WebKit)',
    engine: 'webkit',
    description: 'WebKit with iOS mobile emulation',
    available: false,
    availabilityNote: 'Requires Playwright WebKit build in worker image',
  },
];

export const DEFAULT_SCAN_CONFIG = {
  mode: 'site' as const,
  maxPages: 40,
  maxDepth: 6,
  // Every preset: a full scan covers the whole responsive matrix by default.
  // The plan's capture ceiling (or the operator's env override) is what bounds
  // the task count, and reaching it is reported, never silent.
  devices: [
    'desktop-1920',
    'desktop-1600',
    'desktop-1440',
    'desktop-1366',
    'desktop-1280',
    'tablet-1024',
    'tablet-834',
    'tablet-768',
    'mobile-430',
    'mobile-393',
    'mobile-390',
    'mobile-375',
    'mobile-360',
  ],
  engines: ['chromium' as BrowserEngine],
  captureTypes: ['full-page' as const, 'viewport' as const],
  excludePatterns: ['/admin', '/login', '/checkout', '/cart'],
  includeQueryParams: false,
  readiness: 'load' as const,
  delayMs: 600,
  extractSections: true,
};
