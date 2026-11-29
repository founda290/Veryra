import { describe, expect, it } from 'vitest';
import { contrastRatio, analyseProfile, toRecommendations } from '@/lib/analysis';
import type { DesignProfile } from '@/lib/types';

function profile(overrides: Partial<DesignProfile> = {}): DesignProfile {
  return {
    id: 'p1',
    pageId: 'page-1',
    typography: { families: ['Inter'], sizes: [16, 18, 24, 32, 48], weights: [400, 700], lineHeights: [1.5] },
    colors: { primary: '#2F6B45', background: '#FFFFFF', text: '#14181A', accent: '#8FAE96', palette: ['#2F6B45', '#FFFFFF', '#14181A'] },
    spacing: { commonGaps: [8, 16, 24, 32], sectionPadding: [64, 96] },
    layout: { maxContainerWidth: 1200, hasHorizontalOverflow: false, overflowPx: 0 },
    accessibility: {
      imagesMissingAlt: 0,
      imagesTotal: 10,
      headingOrder: ['h1', 'h2', 'h3'],
      inputsMissingLabel: 0,
      inputsTotal: 4,
      smallTouchTargets: 0,
    },
    designTokens: { '--color-primary': '#2F6B45' },
    ...overrides,
  };
}

describe('contrastRatio', () => {
  it('returns 21:1 for black on white and 1:1 for identical colours', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 1);
  });

  it('is symmetric', () => {
    const a = contrastRatio('#2F6B45', '#FFFFFF');
    const b = contrastRatio('#FFFFFF', '#2F6B45');
    expect(a).toBeCloseTo(b as number, 5);
  });

  it('measures the WCAG failure cases correctly', () => {
    // Light grey on white — the classic "looks fine, fails 4.5:1" case.
    expect(contrastRatio('#CCCCCC', '#FFFFFF') as number).toBeLessThan(4.5);
    // Dark green on white passes AA for normal text.
    expect(contrastRatio('#2F6B45', '#FFFFFF') as number).toBeGreaterThan(4.5);
  });

  it('returns null for colours it cannot parse rather than guessing', () => {
    expect(contrastRatio('not-a-colour', '#FFFFFF')).toBeNull();
    expect(contrastRatio('#12345', '#FFFFFF')).toBeNull();
    expect(contrastRatio('', '')).toBeNull();
  });

  it('accepts 3-digit hex and rgb() spellings', () => {
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 0);
    expect(contrastRatio('rgb(0,0,0)', 'rgb(255,255,255)')).toBeCloseTo(21, 0);
  });
});

describe('analyseProfile', () => {
  it('produces measured findings for a profile with real problems', () => {
    const bad = profile({
      accessibility: {
        imagesMissingAlt: 6,
        imagesTotal: 10,
        headingOrder: ['h1', 'h3'],
        inputsMissingLabel: 2,
        inputsTotal: 4,
        smallTouchTargets: 5,
      },
      layout: { maxContainerWidth: null, hasHorizontalOverflow: true, overflowPx: 48 },
      typography: {
        families: ['Inter', 'Georgia', 'Roboto', 'Arial', 'Helvetica'],
        sizes: [11, 13, 14, 15, 16, 17, 19, 21, 24, 27, 33, 41],
        weights: [300, 400, 500, 600, 700],
        lineHeights: [1.1],
      },
      colors: {
        primary: null,
        background: '#FFFFFF',
        text: '#CCCCCC',
        accent: null,
        palette: ['#CCCCCC', '#FFFFFF', '#DDDDDD', '#EEEEEE', '#111111', '#222222', '#333333', '#444444', '#555555'],
      },
      spacing: { commonGaps: [7, 13, 17, 23, 29, 31, 37, 41, 43], sectionPadding: [10, 100] },
    });
    const drafts = analyseProfile(bad, 'https://example.com/', 'desktop-1440');
    expect(drafts.length).toBeGreaterThan(3);
    const categories = drafts.map((d) => d.category);
    expect(categories).toContain('accessibility');
    expect(categories).toContain('typography');
    // Every draft must state where its confidence comes from.
    for (const d of drafts) {
      expect(['measured', 'estimated']).toContain(d.confidenceBasis);
      expect(d.description.length).toBeGreaterThan(10);
      expect(typeof d.evidence).toBe('string');
      expect(d.evidence.length).toBeGreaterThan(0);
    }
  });

  it('reports low body-text contrast as a measured finding', () => {
    const drafts = analyseProfile(
      profile({ colors: { primary: null, background: '#FFFFFF', text: '#CCCCCC', accent: null, palette: ['#CCCCCC', '#FFFFFF'] } }),
      'https://example.com/',
      'desktop-1440',
    );
    const contrast = drafts.filter((d) => /contrast/i.test(d.description) || d.category === 'accessibility' || d.category === 'colour');
    expect(contrast.length).toBeGreaterThan(0);
  });

  it('does not invent findings for a clean profile', () => {
    const drafts = analyseProfile(profile(), 'https://example.com/', 'desktop-1440');
    const critical = drafts.filter((d) => d.priority === 'critical');
    expect(critical).toHaveLength(0);
  });

  it('attributes findings to the device that was measured', () => {
    const drafts = analyseProfile(
      profile({ layout: { maxContainerWidth: null, hasHorizontalOverflow: true, overflowPx: 120 } }),
      'https://example.com/pricing',
      'mobile-390',
    );
    expect(drafts.length).toBeGreaterThan(0);
    const overflow = drafts.find((d) => /overflow/i.test(d.description));
    expect(overflow).toBeTruthy();
    expect(overflow?.affectedDevices).toEqual(['mobile-390']);
    expect(overflow?.evidence).toContain('120px'); // the measured value, not a guess
    expect(overflow?.confidenceBasis).toBe('measured');
    expect(overflow?.priority).toBe('critical');
  });
});

describe('toRecommendations', () => {
  it('assigns ids, audit linkage, defaults and review state', () => {
    const drafts = analyseProfile(
      profile({
        accessibility: {
          imagesMissingAlt: 3,
          imagesTotal: 5,
          headingOrder: ['h1', 'h3'],
          inputsMissingLabel: 1,
          inputsTotal: 2,
          smallTouchTargets: 2,
        },
      }),
      'https://example.com/',
      'desktop-1440',
    );
    const recs = toRecommendations(drafts, 'audit-1', 'page-1');
    expect(recs).toHaveLength(drafts.length);
    for (const r of recs) {
      expect(r.id).toBeTruthy();
      expect(r.auditId).toBe('audit-1');
      expect(r.pageId).toBe('page-1');
      expect(r.status).toBe('open');
      expect(r.confidence).toBeGreaterThanOrEqual(0);
      expect(r.confidence).toBeLessThanOrEqual(1);
      expect(['critical', 'high', 'medium', 'low', 'informational']).toContain(r.priority);
      expect(Array.isArray(r.affectedDevices)).toBe(true);
    }
    expect(new Set(recs.map((r) => r.id)).size).toBe(recs.length);
  });
});
