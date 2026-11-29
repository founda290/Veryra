// Design analysis engine.
// Deterministic, evidence-based audit over captured design profiles.
// Every finding cites a measured value. Estimates are labelled as such.
// An optional AI provider can add narrative (see ai.ts) — never fabricated.
import type { DesignProfile, Recommendation, Priority } from './types';
import { uid, nowIso } from './store';

/**
 * Parse a CSS colour into sRGB channels (0–255).
 * Captured profiles store hex values, browsers report computed styles as rgb(),
 * and authors use hsl() and named colours — all four must work or contrast
 * checks silently return null and the audit loses a real, measured finding.
 */
const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  brown: '#a52a2a',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  olive: '#808000',
  aqua: '#00ffff',
  teal: '#008080',
  navy: '#000080',
  fuchsia: '#ff00ff',
  coral: '#ff7f50',
  salmon: '#fa8072',
  khaki: '#f0e68c',
  beige: '#f5f5dc',
  ivory: '#fffff0',
  turquoise: '#40e0d0',
  violet: '#ee82ee',
  indigo: '#4b0082',
  crimson: '#dc143c',
  lavender: '#e6e6fa',
  plum: '#dda0dd',
  orchid: '#da70d6',
  tan: '#d2b48c',
  skyblue: '#87ceeb',
  steelblue: '#4682b4',
  seagreen: '#2e8b57',
  forestgreen: '#228b22',
  darkgreen: '#006400',
  lightgreen: '#90ee90',
  darkblue: '#00008b',
  lightblue: '#add8e6',
  darkred: '#8b0000',
  gold: '#ffd700',
  bronze: '#cd7f32',
  copper: '#b87333',
  transparent: '#00000000',
};

export function parseColor(input: string): { r: number; g: number; b: number; a: number } | null {
  const raw = String(input || '')
    .trim()
    .toLowerCase();
  if (!raw) return null;

  const named = NAMED_COLORS[raw];
  const hex = named ?? (/^#([0-9a-f]{3,8})$/.test(raw) ? raw : null);
  if (hex && hex.startsWith('#')) {
    let h = hex.slice(1);
    if (h.length === 3 || h.length === 4)
      h = h
        .split('')
        .map((c) => c + c)
        .join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const r = parseInt(h.slice(0, 2), 16),
      g = parseInt(h.slice(2, 4), 16),
      b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    if ([r, g, b].some((n) => Number.isNaN(n))) return null;
    return { r, g, b, a };
  }

  const rgb = raw.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const [r, g, b] = parts.slice(0, 3).map((v) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v)));
    const a = parts.length > 3 ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
    if ([r, g, b, a].some((n) => Number.isNaN(n))) return null;
    if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
    return { r, g, b, a };
  }

  const hsl = raw.match(/^hsla?\(([^)]+)\)$/);
  if (hsl) {
    const parts = hsl[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const h = (((parseFloat(parts[0]) % 360) + 360) % 360) / 360;
    const s = parseFloat(parts[1]) / 100;
    const l = parseFloat(parts[2]) / 100;
    const a = parts.length > 3 ? parseFloat(parts[3]) / (parts[3].endsWith('%') ? 100 : 1) : 1;
    if ([h, s, l, a].some((n) => Number.isNaN(n))) return null;
    if (s === 0) {
      const v = Math.round(l * 255);
      return { r: v, g: v, b: v, a };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (t: number) => {
      const tt = ((t % 1) + 1) % 1;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    return {
      r: Math.round(channel(h + 1 / 3) * 255),
      g: Math.round(channel(h) * 255),
      b: Math.round(channel(h - 1 / 3) * 255),
      a,
    };
  }

  return null;
}

/** Relative luminance per WCAG 2.2 (sRGB, alpha ignored — it composites over a background). */
function luminance(colour: string): number | null {
  const c = parseColor(colour);
  if (!c) return null;
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

/**
 * WCAG contrast ratio between two colours, rounded to 2 decimals.
 * Returns null only when a colour cannot be parsed — never a fabricated ratio.
 */
export function contrastRatio(fg: string, bg: string): number | null {
  const l1 = luminance(fg),
    l2 = luminance(bg);
  if (l1 === null || l2 === null) return null;
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

interface RecDraft {
  category: string;
  priority: Priority;
  description: string;
  evidence: string;
  recommendation: string;
  expectedBenefit: string;
  affectedDevices: string[];
  confidence: number;
  confidenceBasis: 'measured' | 'estimated';
  implementation: string;
  previewAvailable: boolean;
}

export function analyseProfile(profile: DesignProfile, pageUrl: string, deviceLabel: string): RecDraft[] {
  const out: RecDraft[] = [];
  const dev = [deviceLabel];

  // --- Colour / contrast (measured) ---
  if (profile.colors.text && profile.colors.background) {
    const ratio = contrastRatio(profile.colors.text, profile.colors.background);
    if (ratio !== null && ratio < 4.5) {
      out.push({
        category: 'colour',
        priority: ratio < 3 ? 'critical' : 'high',
        description: `Body text contrast is ${ratio}:1 against the page background (WCAG AA requires 4.5:1).`,
        evidence: `Measured computed styles: text ${profile.colors.text} on background ${profile.colors.background} → ${ratio}:1.`,
        recommendation:
          'Darken the text colour or lighten the background until contrast reaches at least 4.5:1 for body text (3:1 for large text).',
        expectedBenefit: 'Improved readability for all users, including those with low vision; WCAG 2.2 AA compliance.',
        affectedDevices: dev,
        confidence: 0.98,
        confidenceBasis: 'measured',
        implementation: 'Adjust the text token (e.g. --color-text) and verify with a contrast checker; re-run the audit.',
        previewAvailable: true,
      });
    }
  }
  if (profile.colors.palette.length > 10) {
    out.push({
      category: 'colour',
      priority: 'low',
      description: `${profile.colors.palette.length} distinct colours detected on this page — palette may be inconsistent.`,
      evidence: `Computed colour palette: ${profile.colors.palette.join(', ')}.`,
      recommendation: 'Consolidate to a documented palette (primary, secondary, accent, neutrals) and replace one-off colours with tokens.',
      expectedBenefit: 'More coherent brand appearance and easier maintenance.',
      affectedDevices: dev,
      confidence: 0.7,
      confidenceBasis: 'estimated',
      implementation: 'Define CSS custom properties for each palette role; audit components for one-off hex values.',
      previewAvailable: true,
    });
  }

  // --- Typography (measured) ---
  const sizes = profile.typography.sizes;
  if (sizes.length > 12) {
    out.push({
      category: 'typography',
      priority: 'medium',
      description: `${sizes.length} distinct font sizes detected — type scale may lack rhythm.`,
      evidence: `Measured sizes (px): ${sizes.join(', ')}.`,
      recommendation: 'Adopt a modular type scale (e.g. 1.25 ratio) with 6–8 steps and map each size to a token.',
      expectedBenefit: 'Clearer hierarchy and more consistent vertical rhythm.',
      affectedDevices: dev,
      confidence: 0.8,
      confidenceBasis: 'measured',
      implementation: 'Define --font-size-* tokens; replace ad-hoc sizes in components.',
      previewAvailable: true,
    });
  }
  if (profile.typography.families.length > 3) {
    out.push({
      category: 'typography',
      priority: 'medium',
      description: `${profile.typography.families.length} font families in use: ${profile.typography.families.join(', ')}.`,
      evidence: 'Computed font-family values sampled across the page.',
      recommendation: 'Limit to two families (display + body) plus a monospace for technical text.',
      expectedBenefit: 'Faster font loading and a more deliberate editorial voice.',
      affectedDevices: dev,
      confidence: 0.75,
      confidenceBasis: 'measured',
      implementation: 'Keep the display and body families; replace others with one of them.',
      previewAvailable: true,
    });
  }
  const smallText = sizes.filter((s) => s < 12);
  if (smallText.length) {
    out.push({
      category: 'typography',
      priority: 'high',
      description: `Text smaller than 12px detected (${smallText.join(', ')}px) — below comfortable reading size.`,
      evidence: 'Measured font sizes include values under 12px.',
      recommendation: 'Raise minimum body/caption size to 12–14px; reserve smaller sizes for non-essential metadata only.',
      expectedBenefit: 'Better readability, especially on mobile.',
      affectedDevices: dev,
      confidence: 0.9,
      confidenceBasis: 'measured',
      implementation: 'Update caption/label tokens; check contrast at the new size.',
      previewAvailable: true,
    });
  }

  // --- Spacing (measured) ---
  if (profile.spacing.commonGaps.length > 8) {
    out.push({
      category: 'spacing',
      priority: 'medium',
      description: `${profile.spacing.commonGaps.length} distinct gap values — spacing system may be ad-hoc.`,
      evidence: `Measured gaps (px): ${profile.spacing.commonGaps.join(', ')}.`,
      recommendation: 'Adopt a 4px-based spacing scale (4, 8, 12, 16, 24, 32, 48, 64) and map gaps to tokens.',
      expectedBenefit: 'Consistent rhythm and easier responsive scaling.',
      affectedDevices: dev,
      confidence: 0.8,
      confidenceBasis: 'measured',
      implementation: 'Define --space-* tokens; replace one-off gap values.',
      previewAvailable: true,
    });
  }

  // --- Layout / responsiveness (measured) ---
  if (profile.layout.hasHorizontalOverflow) {
    out.push({
      category: 'responsiveness',
      priority: 'critical',
      description: `Horizontal overflow of ${profile.layout.overflowPx}px at ${deviceLabel} — content is clipped or scrolls sideways.`,
      evidence: `document.scrollWidth exceeds viewport width by ${profile.layout.overflowPx}px at ${deviceLabel}.`,
      recommendation:
        'Find the offending element (fixed widths, negative margins, unbreakable content) and constrain it to the viewport; add overflow-x protection on the root.',
      expectedBenefit: 'No clipped content; correct mobile experience.',
      affectedDevices: dev,
      confidence: 0.95,
      confidenceBasis: 'measured',
      implementation: 'Use max-width: 100% on media/embeds; replace fixed pixel widths with fluid units; test at 360–430px.',
      previewAvailable: true,
    });
  }
  if (profile.layout.maxContainerWidth && profile.layout.maxContainerWidth > 1600) {
    out.push({
      category: 'layout',
      priority: 'low',
      description: `Content container spans ${profile.layout.maxContainerWidth}px — very wide lines hurt readability on large screens.`,
      evidence: `Widest top-level element measured at ${profile.layout.maxContainerWidth}px.`,
      recommendation: 'Cap text containers around 65–75ch and overall content at 1200–1440px.',
      expectedBenefit: 'More comfortable reading measure on large displays.',
      affectedDevices: dev,
      confidence: 0.7,
      confidenceBasis: 'estimated',
      implementation: 'Add max-width to the container token; centre with margin-inline: auto.',
      previewAvailable: true,
    });
  }

  // --- Accessibility (measured) ---
  const a = profile.accessibility;
  if (a.imagesTotal > 0 && a.imagesMissingAlt > 0) {
    out.push({
      category: 'accessibility',
      priority: 'high',
      description: `${a.imagesMissingAlt} of ${a.imagesTotal} images are missing alt text.`,
      evidence: 'DOM audit: <img> elements without an alt attribute.',
      recommendation: 'Add descriptive alt text to content images; use alt="" for purely decorative images.',
      expectedBenefit: 'Screen-reader users get equivalent information; WCAG 1.1.1 compliance.',
      affectedDevices: dev,
      confidence: 0.98,
      confidenceBasis: 'measured',
      implementation: 'Add alt attributes in templates; add a lint rule for missing alt.',
      previewAvailable: false,
    });
  }
  if (a.inputsTotal > 0 && a.inputsMissingLabel > 0) {
    out.push({
      category: 'accessibility',
      priority: 'high',
      description: `${a.inputsMissingLabel} of ${a.inputsTotal} form inputs have no associated <label>.`,
      evidence: 'DOM audit: inputs without label[for] association.',
      recommendation: 'Associate every input with a visible label (or aria-label where a visible label is impossible).',
      expectedBenefit: 'Forms become operable and understandable with assistive technology.',
      affectedDevices: dev,
      confidence: 0.95,
      confidenceBasis: 'measured',
      implementation: 'Add <label for="…"> for each input; verify focus order.',
      previewAvailable: false,
    });
  }
  // Heading order check.
  const order = a.headingOrder;
  let skipped = false;
  for (let i = 1; i < order.length; i++) {
    const prev = Number(order[i - 1][1]),
      cur = Number(order[i][1]);
    if (cur > prev + 1) {
      skipped = true;
      break;
    }
  }
  if (skipped) {
    out.push({
      category: 'accessibility',
      priority: 'medium',
      description: 'Heading levels are skipped (e.g. h1 → h3), breaking document outline navigation.',
      evidence: `Heading sequence: ${order.join(' → ')}.`,
      recommendation: 'Use headings in order without skipping levels; style them with classes instead of changing levels for size.',
      expectedBenefit: 'Reliable heading navigation for screen-reader users.',
      affectedDevices: dev,
      confidence: 0.9,
      confidenceBasis: 'measured',
      implementation: 'Re-level headings to a strict sequence; apply visual size via CSS.',
      previewAvailable: false,
    });
  }
  if (a.smallTouchTargets > 5) {
    out.push({
      category: 'accessibility',
      priority: 'medium',
      description: `${a.smallTouchTargets} interactive elements are smaller than 24×24px — below WCAG 2.2 target-size minimum.`,
      evidence: 'Measured bounding boxes of links/buttons under 24px in one dimension.',
      recommendation: 'Increase hit areas to at least 24×24px (44×44px preferred on touch) via padding, not just visual size.',
      expectedBenefit: 'Easier tapping on mobile; fewer mis-taps.',
      affectedDevices: dev,
      confidence: 0.85,
      confidenceBasis: 'measured',
      implementation: 'Add padding to small links/buttons; keep visual size via inner elements if needed.',
      previewAvailable: true,
    });
  }

  void pageUrl;
  return out;
}

export function toRecommendations(drafts: RecDraft[], auditId: string, pageId: string): Recommendation[] {
  return drafts.map((d) => ({
    id: uid(),
    auditId,
    pageId,
    sectionId: null,
    category: d.category,
    priority: d.priority,
    description: d.description,
    evidence: d.evidence,
    recommendation: d.recommendation,
    expectedBenefit: d.expectedBenefit,
    affectedDevices: d.affectedDevices,
    confidence: d.confidence,
    confidenceBasis: d.confidenceBasis,
    implementation: d.implementation,
    previewAvailable: d.previewAvailable,
    status: 'open' as const,
    createdAt: nowIso(),
  }));
}
