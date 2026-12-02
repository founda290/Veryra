import { aiStatus } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { veyraLocalEnabled } from '@/lib/veyra-ai';
import { json, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * AI capability status. Tells the UI honestly whether a model is configured and
 * which model each task would route to, so the assistant can disclose when it is
 * using the built-in Veyra engine or the deterministic local parser instead of
 * a language model.
 */
export async function GET() {
  try {
    const status = aiStatus();
    const user = await getSessionUser();
    const veyraEnabled = user ? await veyraLocalEnabled(getStore(), user.id) : true;
    return json({
      configured: status.configured,
      veyraLocal: { available: true, enabled: veyraEnabled },
      engine: status.configured
        ? {
            mode: 'model' as const,
            provider: status.providers.find((p) => !p.circuitOpen)?.id ?? null,
            model: status.routing.text,
            skills: [],
          }
        : { mode: veyraEnabled ? ('veyra-local' as const) : ('local-parser' as const), skills: [] },
      routing: status.routing,
      providers: status.providers.map((p) => ({
        id: p.id,
        name: p.name,
        circuitOpen: p.circuitOpen,
        models: p.models.map((m) => ({ id: m.id, capabilities: m.capabilities })),
      })),
      disclosure: status.configured
        ? 'Design narrative and structured operations come from the configured model. Applied operations are still schema-validated before they touch a variation.'
        : veyraEnabled
          ? 'No model is configured, so Veyra AI (built-in) answers questions from your own measured data — it never invents numbers and never changes your design. Design instructions use the deterministic parser. Everything works without any key.'
          : 'No model is configured and Veyra AI (built-in) is switched off, so conversational instructions use the deterministic parser. Measured analysis, capture, comparison and exports are unaffected.',
    });
  } catch (e) {
    return serverError(e, 'ai status');
  }
}
