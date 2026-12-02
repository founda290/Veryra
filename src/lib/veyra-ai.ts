// Veyra AI (built-in): a keyless, rules-based engine that anyone can toggle on.
//
// Guardrails (load-bearing — do not weaken):
//   1. It reads ONLY the signed-in user's own measured data (scans, pages,
//      captures, findings) from the store. No network calls, no external model.
//   2. It never invents a number, score or finding. Every figure in a reply is
//      copied verbatim from stored data; when there is no data it says so.
//   3. It never emits design operations. Design instructions return null so the
//      existing deterministic parser (and, when configured, a real model)
//      handles them through the validated operation vocabulary.
//   4. It always discloses what it is: a built-in rules engine, not a language
//      model. Replies carry the "Veyra AI (built-in)" prefix.
import type { Store } from './store';
import type { AssistantContext } from './assistant';

export const VEYRA_AI_PREFIX = 'Veyra AI (built-in)';

export async function veyraLocalEnabled(store: Store, ownerId: string): Promise<boolean> {
  const prefs = await store.getUserPreferences(ownerId);
  return prefs ? prefs.veyraLocalEnabled : true;
}

export async function setVeyraLocalEnabled(store: Store, ownerId: string, enabled: boolean): Promise<void> {
  await store.saveUserPreferences({
    ownerId,
    veyraLocalEnabled: enabled,
    updatedAt: new Date().toISOString(),
  });
}

function matches(text: string, ...patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/**
 * Answer a question from the user's own measured data, or return null when the
 * instruction is not one of the supported question intents (e.g. a design
 * change) or the engine is toggled off — the caller then falls through to the
 * deterministic parser as before.
 */
export async function veyraAssistantReply(store: Store, ctx: AssistantContext, instruction: string): Promise<string | null> {
  if (!(await veyraLocalEnabled(store, ctx.ownerId))) return null;
  const text = instruction.toLowerCase().trim();

  const wantsHelp = matches(text, /\bhelp\b/, /what can you do/, /how do (i|you) work/, /who are you/);
  const wantsProgress = matches(
    text,
    /progress/,
    /\bstatus\b/,
    /how (is|'s|are) (it|the scan|things|we)/,
    /where are we/,
    /is it (done|finished|working)/,
  );
  const wantsFindings = matches(text, /finding/, /\bissues?\b/, /\bproblems?\b/, /wrong with/, /\berrors?\b/, /what did you (find|notice)/);
  const wantsScores = matches(text, /\bscores?\b/, /how good/, /quality/, /how (does|did) it (rank|rate)/, /results?/);
  const wantsPages = matches(text, /how many pages/, /pages (did|were|have|are)/, /list (the )?pages/, /which pages/);

  if (!wantsHelp && !wantsProgress && !wantsFindings && !wantsScores && !wantsPages) return null;

  if (wantsHelp) {
    return [
      `${VEYRA_AI_PREFIX}: I am Veyra's built-in engine — no API key needed, and I never send your data anywhere.`,
      'I answer questions about your own measured data: scan progress, discovered pages, capture results and open findings.',
      'For example: "what is the progress of my scan?", "how many pages were found?", "any issues?".',
      'Design changes (colours, fonts, spacing) are handled by the workspace parser; I never change your design myself.',
    ].join(' ');
  }

  const scans = await store.listScans(ctx.projectId, ctx.ownerId);
  const scan = scans[0] ?? null;
  if (wantsProgress) {
    if (!scan) {
      return `${VEYRA_AI_PREFIX}: There are no scans in this project yet. Start one from the Scan page and I will report its progress here.`;
    }
    const p = scan.progress;
    const done =
      scan.status === 'completed'
        ? 'The scan has finished.'
        : scan.status === 'failed'
          ? 'The scan stopped early.'
          : 'The scan is still running.';
    return (
      `${VEYRA_AI_PREFIX}: Latest scan (${scan.status}) on ${scan.sourceUrl}: ` +
      `${p.discovered} page(s) discovered, ${p.captured} of ${p.total || p.discovered} capture task(s) done (${pct(p.captured, p.total || p.discovered)}%), ` +
      `${p.failed} failed, ${p.blocked} blocked, ${p.queued} still queued. ${done}` +
      (scan.errorSummary ? ` Last error: ${scan.errorSummary}.` : '')
    );
  }
  if (wantsPages) {
    if (!scan) return `${VEYRA_AI_PREFIX}: No scan yet, so there are no pages to count. Start a scan first.`;
    const pages = await store.listPages(scan.id);
    const blocked = pages.filter((x) => x.status === 'blocked').length;
    const failed = pages.filter((x) => x.status === 'failed').length;
    const sample = pages.slice(0, 5).map((x) => x.url);
    return (
      `${VEYRA_AI_PREFIX}: The latest scan found ${pages.length} page(s)` +
      (blocked ? `, ${blocked} blocked (login walls or anti-bot checks)` : '') +
      (failed ? `, ${failed} failed` : '') +
      '. ' +
      (pages.length ? `First few: ${sample.join(', ')}.` : 'No individual pages were recorded yet — discovery may still be running.')
    );
  }
  if (wantsFindings) {
    const recs = await store.listProjectRecommendations(ctx.projectId);
    const open = recs.filter((r) => r.status === 'open');
    if (!open.length) {
      return recs.length
        ? `${VEYRA_AI_PREFIX}: No findings are open right now — ${recs.length} earlier finding(s) were accepted or dismissed.`
        : `${VEYRA_AI_PREFIX}: No findings recorded yet. Findings appear after a scan finishes analysing its captures. Nothing is invented in the meantime.`;
    }
    const byPriority = ['critical', 'high', 'medium', 'low', 'informational'] as const;
    const counts = byPriority.map((p) => `${open.filter((r) => r.priority === p).length} ${p}`).filter((s) => !s.startsWith('0 '));
    const top = open.find((r) => r.priority === 'critical') ?? open.find((r) => r.priority === 'high') ?? open[0];
    return (
      `${VEYRA_AI_PREFIX}: There ${open.length === 1 ? 'is' : 'are'} ${open.length} open finding(s) — ${counts.join(', ')}. ` +
      `Top one: [${top.priority}] ${top.description} Fix: ${top.recommendation}`
    );
  }
  // wantsScores
  const recs = await store.listProjectRecommendations(ctx.projectId);
  const open = recs.filter((r) => r.status === 'open');
  const pages = scan ? await store.listPages(scan.id) : [];
  const capturedPages = pages.filter((x) => x.status === 'captured').length;
  return (
    `${VEYRA_AI_PREFIX}: I never invent an overall score — a made-up number is worse than none, so I only report what was actually measured. ` +
    `From real data: ${pages.length} page(s) discovered, ${capturedPages} captured, and ${open.length} open finding(s) awaiting action.`
  );
}
