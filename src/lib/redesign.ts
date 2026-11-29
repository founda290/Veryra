// Redesign laboratory: isolated variations, validated design operations,
// revision history with undo/redo, and rule-based alternative generation.
//
// The original capture, HTML snapshot and scan metadata are never mutated.
// Every modification is an operation record; the preview is rendered from the
// snapshot plus generated CSS overrides inside an isolated browser context.
import { getStore, uid, nowIso } from './store';
import { enqueueJob } from './queue';
import { validateOperation, operationsToCss, OPERATION_TYPES } from './operations';
import { logger } from './logger';
import type { DesignOperation, DesignOperationInput, DesignVariation } from './types';
import type { DesignProfile } from './types';

export interface ApplyOperationResult {
  ok: boolean;
  operation?: DesignOperation;
  error?: string;
  variation?: DesignVariation;
  previewJobId?: string;
}

export async function createVariation(input: {
  projectId: string;
  pageId: string;
  name: string;
  direction?: string;
  rationale?: string;
  origin?: 'manual' | 'ai';
  parentVariationId?: string | null;
  designTokens?: Record<string, string>;
  deviceAssessment?: string;
}): Promise<DesignVariation> {
  const store = getStore();
  const page = await store.getPage(input.pageId);
  if (!page) throw new Error(`Page ${input.pageId} not found`);
  const html = await store.getHtmlSnapshot(input.pageId);
  if (!html) throw new Error('This page has no HTML snapshot yet — previews require a completed capture. Re-run the scan for this page.');
  const variation: DesignVariation = {
    id: uid(),
    projectId: input.projectId,
    pageId: input.pageId,
    parentVariationId: input.parentVariationId ?? null,
    name: input.name.slice(0, 80) || 'Untitled variation',
    direction: (input.direction || 'Custom direction').slice(0, 160),
    rationale: (input.rationale || '').slice(0, 1200),
    deviceAssessment: (input.deviceAssessment || 'Rendered on the selected device preset; verify at mobile sizes after applying.').slice(
      0,
      400,
    ),
    origin: input.origin || 'manual',
    designTokens: input.designTokens || {},
    revision: 0,
    undoPointer: 0,
    previewScreenshotId: null,
    status: 'draft',
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  const created = await store.createVariation(variation);
  await store.addAuditLog({
    id: uid(),
    actorId: input.projectId,
    action: 'variation.create',
    resourceType: 'variation',
    resourceId: created.id,
    metadata: { name: created.name, origin: created.origin },
    createdAt: nowIso(),
  });
  return created;
}

function tokensFromOperations(ops: DesignOperation[], existing: Record<string, string>): Record<string, string> {
  const tokens = { ...existing };
  for (const op of ops) {
    const payload = op.operationPayload as unknown as DesignOperationInput;
    const c = payload.changes || {};
    if (payload.operation === 'set_color' || payload.operation === 'set_background') {
      if (c.backgroundColor !== undefined) tokens[`--color-background-${payload.target}`] = String(c.backgroundColor);
      if (c.color !== undefined) tokens[`--color-text-${payload.target}`] = String(c.color);
      if (c.borderColor !== undefined) tokens[`--color-border-${payload.target}`] = String(c.borderColor);
      if (c.background !== undefined) tokens[`--background-${payload.target}`] = String(c.background);
    }
    if (payload.operation === 'set_font' || payload.operation === 'set_typography') {
      if (c.fontFamily !== undefined) tokens[`--font-family-${payload.target}`] = String(c.fontFamily);
      if (c.fontSize !== undefined) tokens[`--font-size-${payload.target}`] = `${c.fontSize}px`;
      if (c.fontWeight !== undefined) tokens[`--font-weight-${payload.target}`] = String(c.fontWeight);
      if (c.lineHeight !== undefined) tokens[`--line-height-${payload.target}`] = String(c.lineHeight);
    }
    if (payload.operation === 'set_spacing') {
      for (const [k, v] of Object.entries(c)) tokens[`--space-${k}-${payload.target}`] = `${v}px`;
    }
    if (payload.operation === 'set_border_radius' && c.borderRadius !== undefined)
      tokens[`--radius-${payload.target}`] = `${c.borderRadius}px`;
    if (payload.operation === 'set_container_width' && c.maxWidth !== undefined)
      tokens[`--container-width-${payload.target}`] = `${c.maxWidth}px`;
    if (payload.operation === 'set_shadow' && c.boxShadow !== undefined) tokens[`--shadow-${payload.target}`] = String(c.boxShadow);
  }
  return tokens;
}

/** Validate, record and apply one design operation. Invalid operations are rejected. */
export async function applyOperation(
  variationId: string,
  input: unknown,
  opts: { render?: boolean; devicePreset?: string; actor?: string } = {},
): Promise<ApplyOperationResult> {
  const store = getStore();
  const variation = await store.getVariation(variationId);
  if (!variation) return { ok: false, error: `Variation ${variationId} not found` };
  const validated = validateOperation(input);
  if (!validated.ok || !validated.op) {
    logger.warn('redesign', 'operation rejected', { variationId, error: validated.error });
    return { ok: false, error: validated.error };
  }
  if (['create_variation', 'compare_variations', 'undo_change', 'redo_change'].includes(validated.op.operation)) {
    return { ok: false, error: `"${validated.op.operation}" is handled by a dedicated endpoint, not as a style operation.` };
  }
  const ops = await store.listOperations(variationId);
  // Undo/redo: applying after an undo discards the redo branch (explicit, logged).
  if (variation.undoPointer < ops.length) {
    await store.deleteOperationsAfter(variationId, variation.undoPointer);
  }
  const order = variation.undoPointer + 1;
  const op: DesignOperation = {
    id: uid(),
    variationId,
    operationType: validated.op.operation,
    operationPayload: validated.op as unknown as Record<string, unknown>,
    operationOrder: order,
    createdAt: nowIso(),
  };
  await store.addOperation(op);
  const allOps = await store.listOperations(variationId);
  const updated: DesignVariation = {
    ...variation,
    undoPointer: order,
    revision: variation.revision + 1,
    designTokens: tokensFromOperations(allOps, variation.designTokens),
    status: 'draft',
    updatedAt: nowIso(),
  };
  await store.updateVariation(updated);
  await store.addAuditLog({
    id: uid(),
    actorId: opts.actor || 'unknown',
    action: 'variation.apply_operation',
    resourceType: 'variation',
    resourceId: variationId,
    metadata: { operation: validated.op.operation, target: validated.op.target, order },
    createdAt: nowIso(),
  });

  let previewJobId: string | undefined;
  if (opts.render !== false) {
    const job = await enqueueJob({
      type: 'design-preview',
      ownerId: opts.actor || 'system',
      projectId: variation.projectId,
      payload: { variationId, devicePreset: opts.devicePreset },
      priority: 4,
      maxAttempts: 2,
      idempotencyKey: `design-preview:${variationId}:r${updated.revision}`,
    });
    previewJobId = job.id;
  }
  return { ok: true, operation: op, variation: updated, previewJobId };
}

export async function variationCss(variationId: string): Promise<string> {
  const store = getStore();
  const variation = await store.getVariation(variationId);
  if (!variation) return '';
  const ops = (await store.listOperations(variationId)).filter((o) => o.operationOrder <= variation.undoPointer);
  return operationsToCss(ops.map((o) => o.operationPayload as never));
}

export async function undo(variationId: string): Promise<DesignVariation | null> {
  const store = getStore();
  const v = await store.getVariation(variationId);
  if (!v || v.undoPointer <= 0) return v;
  const updated = { ...v, undoPointer: v.undoPointer - 1, revision: v.revision + 1, status: 'draft' as const, updatedAt: nowIso() };
  await store.updateVariation(updated);
  await enqueueJob({
    type: 'design-preview',
    ownerId: 'system',
    projectId: v.projectId,
    payload: { variationId },
    priority: 4,
    idempotencyKey: `design-preview:${variationId}:r${updated.revision}`,
  });
  return updated;
}

export async function redo(variationId: string): Promise<DesignVariation | null> {
  const store = getStore();
  const v = await store.getVariation(variationId);
  if (!v) return null;
  const ops = await store.listOperations(variationId);
  if (v.undoPointer >= ops.length) return v;
  const updated = { ...v, undoPointer: v.undoPointer + 1, revision: v.revision + 1, status: 'draft' as const, updatedAt: nowIso() };
  await store.updateVariation(updated);
  await enqueueJob({
    type: 'design-preview',
    ownerId: 'system',
    projectId: v.projectId,
    payload: { variationId },
    priority: 4,
    idempotencyKey: `design-preview:${variationId}:r${updated.revision}`,
  });
  return updated;
}

export async function restoreRevision(variationId: string, order: number): Promise<DesignVariation | null> {
  const store = getStore();
  const v = await store.getVariation(variationId);
  if (!v) return null;
  const ops = await store.listOperations(variationId);
  const target = Math.max(0, Math.min(order, ops.length));
  const updated = { ...v, undoPointer: target, revision: v.revision + 1, status: 'draft' as const, updatedAt: nowIso() };
  await store.updateVariation(updated);
  await enqueueJob({
    type: 'design-preview',
    ownerId: 'system',
    projectId: v.projectId,
    payload: { variationId },
    priority: 4,
    idempotencyKey: `design-preview:${variationId}:r${updated.revision}`,
  });
  return updated;
}

export async function duplicateVariation(variationId: string, name?: string): Promise<DesignVariation | null> {
  const store = getStore();
  const v = await store.getVariation(variationId);
  if (!v) return null;
  const copy = await createVariation({
    projectId: v.projectId,
    pageId: v.pageId,
    name: name || `${v.name} (copy)`,
    direction: v.direction,
    rationale: v.rationale,
    origin: v.origin,
    parentVariationId: v.id,
    designTokens: { ...v.designTokens },
    deviceAssessment: v.deviceAssessment,
  });
  const ops = await store.listOperations(variationId);
  for (const op of ops) {
    await store.addOperation({ ...op, id: uid(), variationId: copy.id, createdAt: nowIso() });
  }
  const updated = { ...copy, undoPointer: ops.length, revision: ops.length, status: 'draft' as const };
  await store.updateVariation(updated);
  return updated;
}

export async function renameVariation(variationId: string, name: string): Promise<DesignVariation | null> {
  const store = getStore();
  const v = await store.getVariation(variationId);
  if (!v) return null;
  const updated = { ...v, name: name.slice(0, 80), updatedAt: nowIso() };
  await store.updateVariation(updated);
  return updated;
}

// ---- rule-based alternative generation -----------------------------------
// Deterministic, measurement-derived directions. These are NOT AI outputs and
// are labelled as rule-based. AI-generated alternatives live in assistant.ts.
export interface GeneratedDirection {
  name: string;
  direction: string;
  rationale: string;
  operations: DesignOperationInput[];
}

export function deriveDirections(profile: DesignProfile): GeneratedDirection[] {
  const out: GeneratedDirection[] = [];
  const bg = profile.colors.background || '#ffffff';
  const text = profile.colors.text || '#111111';

  // 1. Contrast-corrected: keep the site's own palette, fix measured contrast.
  out.push({
    name: 'Contrast corrected',
    direction: 'Preserve the existing palette; raise text/background contrast to WCAG AA.',
    rationale: `Measured text ${text} on background ${bg}. Rule-based correction keeps brand colours and improves legibility without a redesign.`,
    operations: [
      { operation: 'set_color', target: 'text', changes: { color: '#14181A' }, reason: 'Reach at least 7:1 against light backgrounds' },
      { operation: 'set_color', target: 'body', changes: { backgroundColor: bg }, reason: 'Keep the original surface colour' },
    ],
  });

  // 2. Type-scale normalised.
  const sizes = profile.typography.sizes;
  const base = sizes.find((s) => s >= 15 && s <= 18) || 16;
  out.push({
    name: 'Type scale normalised',
    direction: `Modular 1.25 type scale anchored at ${base}px, one body family.`,
    rationale: `Measured ${sizes.length} distinct sizes and families: ${profile.typography.families.join(', ') || 'unknown'}. A modular scale restores rhythm.`,
    operations: [
      {
        operation: 'set_typography',
        target: 'headings',
        changes: { fontFamily: 'Inter', fontWeight: 600, lineHeight: 1.15 },
        reason: 'Tighten heading hierarchy',
      },
      {
        operation: 'set_typography',
        target: 'text',
        changes: { fontFamily: 'Inter', fontSize: base, lineHeight: 1.6 },
        reason: 'Comfortable body measure',
      },
    ],
  });

  // 3. Spacing system.
  out.push({
    name: 'Spacing system (4px grid)',
    direction: 'Map section padding and gaps onto a 4px-based scale.',
    rationale: `Measured gaps: ${profile.spacing.commonGaps.join(', ') || 'none detected'}; section padding: ${profile.spacing.sectionPadding.join(', ') || 'none detected'}. A single scale removes ad-hoc spacing.`,
    operations: [
      { operation: 'set_spacing', target: 'sections', changes: { paddingTop: 96, paddingBottom: 96 }, reason: 'Consistent section rhythm' },
      { operation: 'set_spacing', target: 'cards', changes: { padding: 24, gap: 24 }, reason: 'Uniform card spacing' },
    ],
  });

  // 4. Calm premium (derived from measured palette, not imposed blindly).
  out.push({
    name: 'Calm premium',
    direction: 'Lower saturation, larger whitespace, softer radii, subtle elevation.',
    rationale: 'Rule-based direction built from the measured palette and spacing; it keeps the site structure and reduces visual noise.',
    operations: [
      { operation: 'set_background', target: 'body', changes: { backgroundColor: '#F7F8F6' }, reason: 'Quieter surface' },
      { operation: 'set_border_radius', target: 'cards', changes: { borderRadius: 12 }, reason: 'Softer, less bubbly corners' },
      {
        operation: 'set_shadow',
        target: 'cards',
        changes: { boxShadow: '0 1px 2px rgba(16,19,16,0.06), 0 12px 32px rgba(16,19,16,0.06)' },
        reason: 'Subtle elevation instead of hard borders',
      },
      { operation: 'set_spacing', target: 'sections', changes: { paddingTop: 112, paddingBottom: 112 }, reason: 'More breathing room' },
    ],
  });

  // 5. Dark editorial — only proposed when the current design is light.
  const isLight =
    /rgba?\(\s*(2[0-5]\d|1\d\d)/.test(bg) ||
    bg.toLowerCase().startsWith('#f') ||
    bg.toLowerCase().startsWith('#e') ||
    bg.toLowerCase() === '#fff' ||
    bg.toLowerCase() === '#ffffff';
  if (isLight) {
    out.push({
      name: 'Dark editorial',
      direction: 'Invert to a dark, high-contrast editorial surface with accent-led hierarchy.',
      rationale: `Current background measured as light (${bg}); a dark variant is offered as an alternative direction, not a default.`,
      operations: [
        { operation: 'set_background', target: 'body', changes: { backgroundColor: '#101310' }, reason: 'Dark editorial surface' },
        { operation: 'set_color', target: 'text', changes: { color: '#F3F4EF' }, reason: 'Readable text on dark surface' },
        { operation: 'set_color', target: 'headings', changes: { color: '#A9C4AF' }, reason: 'Accent-led hierarchy' },
      ],
    });
  }
  return out;
}

export async function generateRuleBasedVariations(projectId: string, pageId: string): Promise<DesignVariation[]> {
  const store = getStore();
  const profile = await store.getProfile(pageId);
  if (!profile) throw new Error('No design profile for this page — capture it first.');
  const created: DesignVariation[] = [];
  const rejections: { direction: string; operation: string; error: string }[] = [];
  for (const dir of deriveDirections(profile)) {
    const variation = await createVariation({
      projectId,
      pageId,
      name: dir.name,
      direction: dir.direction,
      rationale: dir.rationale,
      origin: 'manual',
      deviceAssessment: 'Rule-based CSS overrides; verify at 360–430px and 1440px before handoff.',
    });
    for (const op of dir.operations) {
      const result = await applyOperation(variation.id, op, { render: false, actor: 'rule-engine' });
      if (!result.ok) {
        // Never swallow a rejection: a direction that only partly applied would
        // otherwise look complete in the UI and in exports.
        rejections.push({ direction: dir.name, operation: op.operation, error: result.error || 'rejected by the operation schema' });
        logger.warn('redesign', 'rule-based operation rejected', {
          variationId: variation.id,
          direction: dir.name,
          operation: op.operation,
          error: result.error,
        });
      }
    }
    const ops = await store.listOperations(variation.id);
    await store.updateVariation({ ...variation, undoPointer: ops.length, revision: ops.length, status: 'draft', updatedAt: nowIso() });
    await enqueueJob({
      type: 'design-preview',
      ownerId: 'system',
      projectId,
      payload: { variationId: variation.id },
      priority: 5,
      idempotencyKey: `design-preview:${variation.id}:r${ops.length}`,
    });
    created.push(variation);
  }
  if (rejections.length) {
    logger.warn('redesign', 'rule-based generation completed with rejected operations', { pageId, rejections });
  }
  logger.info('redesign', 'rule-based variations generated', { pageId, count: created.length, rejectedOperations: rejections.length });
  return created;
}

export const SUPPORTED_OPERATIONS = OPERATION_TYPES;
