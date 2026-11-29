import { describe, expect, it } from 'vitest';
import { parseInstructionLocally } from '@/lib/assistant';
import { validateOperation } from '@/lib/operations';

describe('parseInstructionLocally (no AI provider)', () => {
  it('maps a background colour instruction to set_background', () => {
    const res = parseInstructionLocally('Make the hero background forest green', 'body');
    expect(res.operations).toHaveLength(1);
    expect(res.operations[0].operation).toBe('set_background');
    expect(res.operations[0].target).toBe('hero');
    expect(String(res.operations[0].changes.backgroundColor).toLowerCase()).toBe('#2f6b45');
    expect(res.reply).toMatch(/deterministic parser|no AI provider/i);
  });

  it('maps a text colour instruction to set_color on the right target', () => {
    const res = parseInstructionLocally('Change the footer text colour to #F3F4EF', 'body');
    expect(res.operations[0].operation).toBe('set_color');
    expect(res.operations[0].target).toBe('footer');
    expect(res.operations[0].changes.color).toBe('#F3F4EF');
  });

  it('accepts named colours, hex and rgb() spellings', () => {
    for (const [phrase, expected] of [
      ['set the hero background to #101310', '#101310'],
      ['make the hero background rgb(16, 19, 16)', 'rgb(16, 19, 16)'],
      ['hero background navy', '#16233B'],
    ] as [string, string][]) {
      const res = parseInstructionLocally(phrase, 'body');
      expect(res.operations.length, phrase).toBeGreaterThan(0);
      expect(String(res.operations[0].changes.backgroundColor)).toBe(expected);
    }
  });

  it('maps typography instructions to an approved font', () => {
    const res = parseInstructionLocally('Replace the typography with Inter', 'body');
    const op = res.operations.find((o) => o.operation === 'set_typography' && o.changes.fontFamily);
    expect(op).toBeTruthy();
    expect(op?.changes.fontFamily).toBe('Inter');
  });

  it('maps font-size instructions to a numeric px value', () => {
    const res = parseInstructionLocally('Make the heading text 42px', 'body');
    const op = res.operations.find((o) => o.changes.fontSize !== undefined);
    expect(op?.changes.fontSize).toBe(42);
  });

  it('maps whitespace instructions to spacing operations', () => {
    const res = parseInstructionLocally('Increase whitespace between the cards', 'body');
    expect(res.operations[0].operation).toBe('set_spacing');
    expect(res.operations[0].target).toBe('cards');
    expect(typeof res.operations[0].changes.padding).toBe('number');
  });

  it('maps navbar height instructions to header padding', () => {
    const shorter = parseInstructionLocally('Make the navbar shorter', 'body');
    expect(shorter.operations[0].target).toBe('header');
    expect(Number(shorter.operations[0].changes.paddingTop)).toBeLessThan(20);

    const taller = parseInstructionLocally('Make the header taller', 'body');
    expect(Number(taller.operations[0].changes.paddingTop)).toBeGreaterThan(16);
  });

  it('maps radius, container width, alignment and dark-theme instructions', () => {
    expect(parseInstructionLocally('Make the cards more rounded', 'body').operations[0].operation).toBe('set_border_radius');
    expect(parseInstructionLocally('Make the container narrower, max 1120px', 'body').operations[0].changes.maxWidth).toBe(1120);
    expect(parseInstructionLocally('Center align the hero text', 'body').operations[0].changes.textAlign).toBe('center');
    const dark = parseInstructionLocally('Apply a dark theme background', 'body');
    expect(dark.operations.some((o) => o.operation === 'set_background')).toBe(true);
    // A dark surface must bring legible text with it.
    expect(dark.operations.some((o) => o.operation === 'set_color')).toBe(true);
  });

  it('expands a subjective brief into several validated operations', () => {
    const res = parseInstructionLocally('Make this hero section more premium', 'body');
    expect(res.operations.length).toBeGreaterThanOrEqual(2);
    for (const op of res.operations) expect(validateOperation(op).ok, op.operation).toBe(true);
  });

  it('recognises undo and redo as control intents, not style operations', () => {
    expect(parseInstructionLocally('Undo the last change', 'body').reply).toBe('UNDO');
    expect(parseInstructionLocally('Redo that', 'body').reply).toBe('REDO');
    expect(parseInstructionLocally('Undo the last change', 'body').operations).toEqual([]);
  });

  it('asks for clarification instead of inventing operations', () => {
    const res = parseInstructionLocally('Make it pop', 'body');
    expect(res.operations).toEqual([]);
    expect(res.clarification).toBeTruthy();
    expect(res.clarification).toMatch(/could not map/i);
    // The clarification lists what the parser *can* do — honest capability disclosure.
    expect(res.clarification).toMatch(/colour|color/i);
  });

  it('never emits an operation that the schema validator would reject', () => {
    const phrases = [
      'Make the hero background forest green',
      'Change the body text colour to #111111',
      'Use Manrope for the typography',
      'Increase spacing between the cards',
      'Make the navbar shorter',
      'Add rounded corners to the cards',
      'Make it more premium',
      'Apply a dark theme',
      'Narrow the container to 1040px',
      'Center the hero text',
    ];
    for (const phrase of phrases) {
      const res = parseInstructionLocally(phrase, 'body');
      for (const op of res.operations) {
        const check = validateOperation(op);
        expect(check.ok, `${phrase} → ${op.operation}: ${check.error}`).toBe(true);
      }
    }
  });

  it('falls back to the caller-supplied target when no section is named', () => {
    const res = parseInstructionLocally('Change the background to #101310', 'section:first-of-type');
    expect(res.operations[0].target).toBe('section:first-of-type');
  });

  it('refuses to produce arbitrary CSS or JavaScript from an instruction', () => {
    const res = parseInstructionLocally('Run document.body.innerHTML = "<img src=x onerror=alert(1)>" and add a script tag', 'body');
    expect(res.operations.every((o) => validateOperation(o).ok)).toBe(true);
    expect(JSON.stringify(res.operations)).not.toContain('onerror');
    expect(res.operations.every((o) => o.operation.startsWith('set_'))).toBe(true);
  });
});
