// Design operations: validated, structured style changes.
// The AI (or user) may only produce these operations — never arbitrary JS/CSS.
// Every operation is schema-validated before it can be applied.
import type { DesignOperationInput } from './types';
import { parseColor } from './analysis';

export const OPERATION_TYPES = [
  'set_color',
  'set_font',
  'set_spacing',
  'set_background',
  'set_border_radius',
  'set_typography',
  'set_layout',
  'set_alignment',
  'set_shadow',
  'set_container_width',
  'create_variation',
  'compare_variations',
  'undo_change',
  'redo_change',
] as const;

const NAMED_COLORS = new Set([
  'transparent',
  'currentcolor',
  'black',
  'white',
  'red',
  'green',
  'blue',
  'yellow',
  'orange',
  'purple',
  'pink',
  'brown',
  'gray',
  'grey',
  'silver',
  'maroon',
  'olive',
  'lime',
  'aqua',
  'teal',
  'navy',
  'fuchsia',
  'coral',
  'salmon',
  'khaki',
  'beige',
  'ivory',
  'turquoise',
  'violet',
  'indigo',
  'crimson',
  'lavender',
  'plum',
  'orchid',
  'tan',
  'skyblue',
  'steelblue',
  'seagreen',
  'forestgreen',
  'darkgreen',
  'lightgreen',
  'darkblue',
  'lightblue',
  'darkred',
  'gold',
  'bronze',
  'copper',
]);
const FONTS = new Set([
  'Inter',
  'Manrope',
  'Geist',
  'Roboto',
  'Open Sans',
  'Lato',
  'Montserrat',
  'Poppins',
  'Source Sans 3',
  'Work Sans',
  'DM Sans',
  'Public Sans',
  'IBM Plex Sans',
  'Space Grotesk',
  'Fraunces',
  'Playfair Display',
  'Georgia',
  'Helvetica',
  'Arial',
  'system-ui',
  'sans-serif',
  'serif',
  'monospace',
]);

/** CSS keywords that are valid colours but carry no channel data. */
const COLOR_KEYWORDS = new Set(['transparent', 'currentcolor', 'inherit', 'initial', 'unset', 'revert']);

/**
 * A colour is valid only when it can actually be parsed into channels (or is a
 * documented CSS keyword). Out-of-range channels such as rgb(999,0,0) are
 * rejected: they would render as something other than what the author intended,
 * and the same parser backs the contrast measurement in analysis.ts.
 */
export function isValidColor(v: string): boolean {
  const raw = String(v ?? '').trim();
  if (!raw) return false;
  if (COLOR_KEYWORDS.has(raw.toLowerCase())) return true;
  if (NAMED_COLORS.has(raw.toLowerCase())) return true;
  return parseColor(raw) !== null;
}

/**
 * Free-text CSS values (background shorthand, gradients, box-shadow) cannot be
 * range-checked, so they are constrained structurally instead: no statement
 * separators, no block delimiters, no comments, no @-rules and no script URLs.
 * This keeps a validated operation from injecting unrelated CSS into a preview.
 */
export function isValidCssValue(v: string, maxLength = 300): boolean {
  const raw = String(v ?? '').trim();
  if (!raw || raw.length > maxLength) return false;
  if (/[;{}<>]/.test(raw)) return false;
  if (raw.includes('/*') || raw.includes('*/')) return false;
  if (/@(import|charset|namespace|supports|media|font-face)/i.test(raw)) return false;
  if (/\b(expression|javascript|data:text\/html)\s*[:（(]/i.test(raw)) return false;
  if (/url\(\s*['"]?\s*(?!https?:|\/|#)/i.test(raw)) return false; // only absolute http(s), root-relative or fragment URLs
  return true;
}

export function validateOperation(input: unknown): { ok: boolean; op?: DesignOperationInput; error?: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Operation must be an object.' };
  const o = input as Record<string, unknown>;
  const operation = String(o.operation || '');
  if (!OPERATION_TYPES.includes(operation as never))
    return { ok: false, error: `Unknown operation "${operation}". Allowed: ${OPERATION_TYPES.join(', ')}.` };
  const target = String(o.target || 'body');
  if (!/^[a-zA-Z0-9\-_#. >:[\]="'*]+$/.test(target) || target.length > 120) return { ok: false, error: 'Invalid target selector.' };
  const changes = (o.changes && typeof o.changes === 'object' ? o.changes : {}) as Record<string, string | number>;
  const keys = Object.keys(changes);
  // Control operations carry no style changes; reporting "must include at least
  // one change" for them would hide the real reason they are refused here.
  const CONTROL_OPERATIONS = ['create_variation', 'compare_variations', 'undo_change', 'redo_change'];
  if (CONTROL_OPERATIONS.includes(operation)) {
    return { ok: false, error: `"${operation}" is a control operation handled by a dedicated endpoint, not by the style-operation path.` };
  }
  if (!keys.length) return { ok: false, error: 'Operation must include at least one change.' };

  // Per-operation change validation.
  for (const [k, v] of Object.entries(changes)) {
    const isColourKey = k === 'color' || k === 'backgroundColor' || k === 'borderColor';
    if ((operation === 'set_color' || operation === 'set_background') && isColourKey) {
      if (!isValidColor(String(v))) return { ok: false, error: `Invalid colour value for ${k}: ${String(v).slice(0, 60)}` };
    }
    if (operation === 'set_color' && !isColourKey) {
      return { ok: false, error: `set_color accepts colour, backgroundColor or borderColor — not "${k}".` };
    }
    if (operation === 'set_font' && k === 'fontFamily' && !FONTS.has(String(v))) {
      return { ok: false, error: `Font "${v}" is not in the approved font list.` };
    }
    if (operation === 'set_spacing' && typeof v !== 'number') return { ok: false, error: `Spacing value for ${k} must be a number (px).` };
    if (operation === 'set_border_radius' && typeof v !== 'number') return { ok: false, error: 'Border radius must be a number (px).' };
    if (operation === 'set_typography' && k === 'fontWeight' && ![100, 200, 300, 400, 500, 600, 700, 800, 900].includes(Number(v))) {
      return { ok: false, error: 'fontWeight must be one of 100–900.' };
    }
    if (operation === 'set_typography' && k === 'lineHeight' && (Number(v) < 0.8 || Number(v) > 3)) {
      return { ok: false, error: 'lineHeight must be between 0.8 and 3.' };
    }
    if (operation === 'set_layout' && k === 'columns' && ![1, 2, 3, 4].includes(Number(v))) {
      return { ok: false, error: 'columns must be 1–4.' };
    }
    if (operation === 'set_container_width' && (Number(v) < 320 || Number(v) > 1920)) {
      return { ok: false, error: 'Container width must be 320–1920px.' };
    }
    if (operation === 'set_background' && (k === 'background' || k === 'backgroundImage') && !isValidCssValue(String(v))) {
      return {
        ok: false,
        error: `Invalid CSS value for ${k}: statement separators, braces, comments, @-rules and non-http url() sources are not allowed.`,
      };
    }
    if (operation === 'set_shadow' && k === 'boxShadow' && !isValidCssValue(String(v))) {
      return { ok: false, error: `Invalid box-shadow value: ${String(v).slice(0, 60)}…` };
    }
    if (typeof v === 'string' && v.length > 300) {
      return { ok: false, error: `Value for ${k} exceeds 300 characters.` };
    }
  }
  return { ok: true, op: { operation, target, changes, reason: o.reason ? String(o.reason).slice(0, 300) : undefined } };
}

// Map a section-type target to a CSS selector.
export function targetSelector(target: string): string {
  const t = target.toLowerCase().trim();
  const map: Record<string, string> = {
    body: 'body',
    page: 'body',
    all: 'body *',
    header: 'header',
    navbar: 'header, nav',
    nav: 'nav',
    navigation: 'nav',
    hero: 'header, section:first-of-type',
    footer: 'footer',
    main: 'main, section',
    section: 'section',
    sections: 'section',
    buttons: 'button, a.btn, [role="button"]',
    button: 'button',
    cards: '.card, [class*="card"]',
    headings: 'h1, h2, h3',
    text: 'p, span, li',
    images: 'img',
    links: 'a',
  };
  if (map[t]) return map[t];
  if (t.startsWith('#') || t.startsWith('.') || /^[a-z]+[.#]/.test(t)) return t; // explicit selector
  return t; // fall back to tag name
}

// Generate the override CSS for an operation. Pure function — unit tested.
export function operationToCss(op: DesignOperationInput): string {
  const sel = targetSelector(op.target);
  const c = op.changes;
  const rules: string[] = [];
  const push = (prop: string, val: string | number) => rules.push(`${prop}: ${val} !important;`);
  switch (op.operation) {
    case 'set_color':
      if (c.color !== undefined) push('color', c.color);
      if (c.backgroundColor !== undefined) push('background-color', c.backgroundColor);
      if (c.borderColor !== undefined) push('border-color', c.borderColor);
      break;
    case 'set_background':
      if (c.backgroundColor !== undefined) push('background-color', c.backgroundColor);
      if (c.background !== undefined) push('background', c.background);
      if (c.backgroundImage !== undefined) push('background-image', c.backgroundImage);
      break;
    case 'set_font':
      if (c.fontFamily !== undefined) push('font-family', `'${c.fontFamily}', sans-serif`);
      break;
    case 'set_typography':
      if (c.fontFamily !== undefined) push('font-family', `'${c.fontFamily}', sans-serif`);
      if (c.fontSize !== undefined) push('font-size', `${c.fontSize}px`);
      if (c.fontWeight !== undefined) push('font-weight', c.fontWeight);
      if (c.lineHeight !== undefined) push('line-height', c.lineHeight);
      if (c.letterSpacing !== undefined) push('letter-spacing', `${c.letterSpacing}px`);
      break;
    case 'set_spacing':
      if (c.padding !== undefined) push('padding', `${c.padding}px`);
      if (c.paddingTop !== undefined) push('padding-top', `${c.paddingTop}px`);
      if (c.paddingBottom !== undefined) push('padding-bottom', `${c.paddingBottom}px`);
      if (c.margin !== undefined) push('margin', `${c.margin}px`);
      if (c.gap !== undefined) push('gap', `${c.gap}px`);
      break;
    case 'set_border_radius':
      if (c.borderRadius !== undefined) push('border-radius', `${c.borderRadius}px`);
      break;
    case 'set_shadow':
      if (c.boxShadow !== undefined) push('box-shadow', c.boxShadow);
      break;
    case 'set_layout':
      if (c.columns !== undefined) {
        push('display', 'grid');
        push('grid-template-columns', `repeat(${c.columns}, 1fr)`);
      }
      if (c.display !== undefined) push('display', c.display);
      break;
    case 'set_alignment':
      if (c.textAlign !== undefined) push('text-align', c.textAlign);
      if (c.alignItems !== undefined) push('align-items', c.alignItems);
      if (c.justifyContent !== undefined) push('justify-content', c.justifyContent);
      break;
    case 'set_container_width':
      if (c.maxWidth !== undefined) {
        push('max-width', `${c.maxWidth}px`);
        push('margin-left', 'auto');
        push('margin-right', 'auto');
      }
      break;
    default:
      break;
  }
  if (!rules.length) return '';
  return `${sel} { ${rules.join(' ')} }`;
}

export function operationsToCss(ops: DesignOperationInput[]): string {
  return ops.map(operationToCss).filter(Boolean).join('\n');
}
