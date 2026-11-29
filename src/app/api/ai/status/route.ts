import { aiStatus } from '@/lib/ai';
import { json, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * AI capability status. Tells the UI honestly whether a model is configured and
 * which model each task would route to, so the assistant can disclose when it is
 * using the deterministic local parser instead of a model.
 */
export async function GET() {
  try {
    const status = aiStatus();
    return json({
      configured: status.configured,
      engine: status.configured
        ? {
            mode: 'model' as const,
            provider: status.providers.find((p) => !p.circuitOpen)?.id ?? null,
            model: status.routing.text,
            skills: [],
          }
        : { mode: 'local-parser' as const, skills: [] },
      routing: status.routing,
      providers: status.providers.map((p) => ({
        id: p.id,
        name: p.name,
        circuitOpen: p.circuitOpen,
        models: p.models.map((m) => ({ id: m.id, capabilities: m.capabilities })),
      })),
      disclosure: status.configured
        ? 'Design narrative and structured operations come from the configured model. Applied operations are still schema-validated before they touch a variation.'
        : 'No model is configured. Measured analysis, capture, comparison and exports are unaffected; conversational instructions are handled by Veyra’s deterministic rule-based parser, which supports a documented subset of phrasings.',
    });
  } catch (e) {
    return serverError(e, 'ai status');
  }
}
