import { describe, expect, it } from 'vitest';
import {
  validateOperation,
  operationToCss,
  operationsToCss,
  targetSelector,
  OPERATION_TYPES,
  isValidColor,
  isValidCssValue,
} from '@/lib/operations';

describe('validateOperation', () => {
  it('accepts a well-formed colour change', () => {
    const res = validateOperation({ operation: 'set_color', target: 'hero', changes: { color: '#101310' } });
    expect(res.ok).toBe(true);
    expect(res.op?.operation).toBe('set_color');
    expect(res.op?.target).toBe('hero');
  });

  it('rejects unknown operations', () => {
    const res = validateOperation({ operation: 'execute_javascript', target: 'body', changes: { code: 'alert(1)' } });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unknown operation/i);
  });

  it('rejects invalid colour values', () => {
    for (const bad of ['not-a-colour', 'red; background: url(evil)', '#12345']) {
      const res = validateOperation({ operation: 'set_color', target: 'body', changes: { color: bad } });
      expect(res.ok, bad).toBe(false);
    }
  });

  it('accepts the documented colour spellings', () => {
    for (const good of ['#FFF', '#101310', '#10131080', 'rgba(16,19,16,0.4)', 'hsl(120 20% 30%)', 'forestgreen', 'transparent']) {
      expect(isValidColor(good), good).toBe(true);
    }
  });

  it('only allows fonts from the approved list', () => {
    expect(validateOperation({ operation: 'set_font', target: 'body', changes: { fontFamily: 'Inter' } }).ok).toBe(true);
    expect(validateOperation({ operation: 'set_font', target: 'body', changes: { fontFamily: 'Comic Sans MS' } }).ok).toBe(false);
  });

  it('requires numeric spacing, radius and container width within range', () => {
    expect(validateOperation({ operation: 'set_spacing', target: 'hero', changes: { padding: 48 } }).ok).toBe(true);
    expect(validateOperation({ operation: 'set_spacing', target: 'hero', changes: { padding: '48px' } }).ok).toBe(false);
    expect(validateOperation({ operation: 'set_border_radius', target: 'cards', changes: { borderRadius: 12 } }).ok).toBe(true);
    expect(validateOperation({ operation: 'set_container_width', target: 'main', changes: { maxWidth: 1200 } }).ok).toBe(true);
    expect(validateOperation({ operation: 'set_container_width', target: 'main', changes: { maxWidth: 20 } }).ok).toBe(false);
    expect(validateOperation({ operation: 'set_container_width', target: 'main', changes: { maxWidth: 4000 } }).ok).toBe(false);
  });

  it('validates typography ranges', () => {
    expect(validateOperation({ operation: 'set_typography', target: 'h1', changes: { fontWeight: 600, lineHeight: 1.2 } }).ok).toBe(true);
    expect(validateOperation({ operation: 'set_typography', target: 'h1', changes: { fontWeight: 550 } }).ok).toBe(false);
    expect(validateOperation({ operation: 'set_typography', target: 'h1', changes: { lineHeight: 5 } }).ok).toBe(false);
  });

  it('validates layout columns', () => {
    expect(validateOperation({ operation: 'set_layout', target: 'cards', changes: { columns: 3 } }).ok).toBe(true);
    expect(validateOperation({ operation: 'set_layout', target: 'cards', changes: { columns: 7 } }).ok).toBe(false);
  });

  it('rejects empty changes and dangerous targets', () => {
    expect(validateOperation({ operation: 'set_color', target: 'body', changes: {} }).ok).toBe(false);
    expect(validateOperation({ operation: 'set_color', target: 'body { color: red }', changes: { color: '#fff' } }).ok).toBe(false);
    expect(validateOperation(null).ok).toBe(false);
    expect(validateOperation('set_color').ok).toBe(false);
  });

  it('accepts every advertised operation type as known', () => {
    expect(OPERATION_TYPES.length).toBeGreaterThanOrEqual(14);
    for (const type of OPERATION_TYPES) {
      const res = validateOperation({ operation: type, target: 'body', changes: { color: '#101310' } });
      // Control operations carry no style changes; they must still be recognised.
      if (!res.ok) expect(res.error, type).not.toMatch(/unknown operation/i);
    }
  });
});

describe('targetSelector', () => {
  it('maps semantic targets to CSS selectors', () => {
    expect(targetSelector('hero')).toBe('header, section:first-of-type');
    expect(targetSelector('navbar')).toBe('header, nav');
    expect(targetSelector('buttons')).toContain('button');
    expect(targetSelector('headings')).toBe('h1, h2, h3');
  });

  it('passes explicit selectors through untouched', () => {
    expect(targetSelector('.pricing-card h3')).toBe('.pricing-card h3');
    expect(targetSelector('#cta')).toBe('#cta');
  });
});

describe('operationToCss', () => {
  it('generates !important overrides scoped to the target selector', () => {
    const css = operationToCss({ operation: 'set_background', target: 'hero', changes: { backgroundColor: '#101310' } });
    expect(css).toContain('header, section:first-of-type');
    expect(css).toContain('background-color: #101310 !important');
  });

  it('adds px units for spacing and radius but not for unitless values', () => {
    expect(operationToCss({ operation: 'set_spacing', target: 'hero', changes: { padding: 48 } })).toContain('padding: 48px !important');
    expect(operationToCss({ operation: 'set_border_radius', target: 'cards', changes: { borderRadius: 12 } })).toContain(
      'border-radius: 12px !important',
    );
    expect(operationToCss({ operation: 'set_typography', target: 'h1', changes: { lineHeight: 1.25 } })).toContain(
      'line-height: 1.25 !important',
    );
  });

  it('expands a column count into a grid', () => {
    const css = operationToCss({ operation: 'set_layout', target: 'cards', changes: { columns: 3 } });
    expect(css).toContain('display: grid !important');
    expect(css).toContain('grid-template-columns: repeat(3, 1fr) !important');
  });

  it('centres a constrained container', () => {
    const css = operationToCss({ operation: 'set_container_width', target: 'main', changes: { maxWidth: 1120 } });
    expect(css).toContain('max-width: 1120px !important');
    expect(css).toContain('margin-left: auto !important');
  });

  it('quotes font families', () => {
    expect(operationToCss({ operation: 'set_font', target: 'body', changes: { fontFamily: 'Inter' } })).toContain(
      `font-family: 'Inter', sans-serif !important`,
    );
  });

  it('emits nothing for an operation with no recognised keys', () => {
    expect(operationToCss({ operation: 'set_color', target: 'body', changes: { unknownKey: 'x' } })).toBe('');
  });

  it('joins multiple operations into one stylesheet', () => {
    const css = operationsToCss([
      { operation: 'set_color', target: 'body', changes: { color: '#F3F4EF' } },
      { operation: 'set_spacing', target: 'hero', changes: { padding: 64 } },
    ]);
    expect(css.split('\n').filter(Boolean)).toHaveLength(2);
  });
});

describe('isValidCssValue', () => {
  it('enforces a length ceiling and structural rules', () => {
    expect(isValidCssValue('none')).toBe(true);
    expect(isValidCssValue('')).toBe(false);
    expect(isValidCssValue('x'.repeat(301))).toBe(false);
    expect(isValidCssValue('a;b')).toBe(false);
  });
});

describe('CSS injection hardening', () => {
  it('rejects out-of-range colour channels', () => {
    expect(isValidColor('rgb(999,0,0)')).toBe(false);
    expect(isValidColor('rgb(0,0,0)')).toBe(true);
    expect(isValidColor('#1234567')).toBe(false);
  });

  it('accepts CSS colour keywords', () => {
    for (const kw of ['transparent', 'currentColor', 'inherit']) expect(isValidColor(kw), kw).toBe(true);
  });

  it('rejects statement separators and block delimiters in free-text CSS values', () => {
    const attacks = [
      'red; } body { display: none',
      'linear-gradient(180deg,#000,#fff); @import url(https://evil.example/x.css)',
      'url(javascript:alert(1))',
      'url(data:text/html,<script>alert(1)</script>)',
      'expression(alert(1))',
      '/* comment */ red',
      'red}'.padEnd(400, 'x'),
    ];
    for (const value of attacks) {
      const res = validateOperation({ operation: 'set_background', target: 'hero', changes: { background: value } });
      expect(res.ok, value.slice(0, 40)).toBe(false);
    }
  });

  it('allows legitimate gradients, images and shadows', () => {
    expect(
      validateOperation({
        operation: 'set_background',
        target: 'hero',
        changes: { background: 'linear-gradient(180deg, #101310 0%, #202621 100%)' },
      }).ok,
    ).toBe(true);
    expect(
      validateOperation({
        operation: 'set_background',
        target: 'hero',
        changes: { backgroundImage: 'url(https://cdn.example.com/hero.webp)' },
      }).ok,
    ).toBe(true);
    expect(
      validateOperation({ operation: 'set_background', target: 'hero', changes: { backgroundImage: 'url(/images/hero.webp)' } }).ok,
    ).toBe(true);
    expect(
      validateOperation({ operation: 'set_shadow', target: 'cards', changes: { boxShadow: '0 12px 32px rgba(16,19,16,0.18)' } }).ok,
    ).toBe(true);
  });

  it('rejects unknown keys on set_color instead of passing them through', () => {
    const res = validateOperation({ operation: 'set_color', target: 'body', changes: { content: 'url(https://evil.example)' } });
    expect(res.ok).toBe(false);
  });
});
