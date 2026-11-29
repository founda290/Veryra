import { getStore, uid, nowIso } from '@/lib/store';
import { runAssistantTurn } from '@/lib/assistant';
import { badRequest, forbidden, guardRate, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import { aiStatus } from '@/lib/ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A turn may call a model and then render a preview in a real browser.
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const url = new URL(request.url);
    const projectId = url.searchParams.get('projectId');
    if (!projectId) return badRequest('projectId is required.');
    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    const conversationId = await store.ensureConversation(projectId, auth.user.id);
    const messages = await store.listMessages(conversationId);
    const status = aiStatus();
    return json({
      conversationId,
      messages: messages.slice(-60),
      ai: {
        configured: status.configured,
        routing: status.routing,
        providers: status.providers.map((p) => ({ id: p.id, name: p.name, models: p.models, circuitOpen: p.circuitOpen })),
      },
      engine: status.configured ? { mode: 'model' as const } : { mode: 'local-parser' as const },
    });
  } catch (e) {
    return serverError(e, 'assistant history');
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const limited = guardRate(auth.user, 'assistant-turn', 20, 60_000);
    if (limited) return limited;

    const parsed = await readJson<{
      projectId?: string;
      pageId?: string;
      sectionId?: string;
      devicePreset?: string;
      variationId?: string;
      instruction?: string;
    }>(request);
    if (!parsed.ok) return parsed.error;

    const { projectId, pageId, sectionId, devicePreset, variationId } = parsed.body;
    const instruction = (parsed.body.instruction || '').trim();
    if (!projectId) return badRequest('projectId is required.');
    if (!instruction) return badRequest('An instruction is required.');
    if (instruction.length > 2000) return badRequest('Instructions must be 2000 characters or fewer.');

    const store = getStore();
    const project = await store.getProject(projectId, auth.user.id);
    if (!project) return notFound('Project');

    if (pageId) {
      const page = await store.getPage(pageId);
      if (!page) return notFound('Page');
      const scans = await store.listScans(projectId, auth.user.id);
      if (!scans.some((s) => s.id === page.scanId)) return forbidden('That page does not belong to this project.');
    }
    if (variationId) {
      const variation = await store.getVariation(variationId);
      if (!variation) return notFound('Variation');
      if (variation.projectId !== projectId) return forbidden('That variation does not belong to this project.');
    }
    if (sectionId) {
      const sections = pageId ? await store.listSections(pageId) : [];
      if (!sections.some((s) => s.id === sectionId)) return badRequest('That section does not belong to the selected page.');
    }

    const result = await runAssistantTurn({ ownerId: auth.user.id, projectId, pageId, sectionId, devicePreset, variationId }, instruction);
    const messages = await store.listMessages(result.conversationId);
    return json({
      ...result,
      userMessage: messages.find((m) => m.id === result.userMessageId) ?? {
        id: result.userMessageId,
        conversationId: result.conversationId,
        role: 'user',
        content: instruction,
        metadata: {},
        createdAt: nowIso(),
      },
      assistantMessage: messages.find((m) => m.id === result.assistantMessageId) ?? {
        id: uid(),
        conversationId: result.conversationId,
        role: 'assistant',
        content: result.reply,
        metadata: {},
        createdAt: nowIso(),
      },
    });
  } catch (e) {
    return serverError(e, 'assistant turn');
  }
}
