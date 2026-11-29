import { getStore } from '@/lib/store';
import { variationCss } from '@/lib/redesign';
import { forbidden, notFound, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** The generated CSS overrides for a variation (what the isolated preview injected). */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const variation = await store.getVariation(id);
    if (!variation) return notFound('Variation');
    const project = await store.getProject(variation.projectId, auth.user.id);
    if (!project) return forbidden('You do not have access to this variation.');

    const css = await variationCss(id);
    const body = `/* Veyra variation "${variation.name}" — revision ${variation.revision}
 * Generated from validated design operations. These overrides were rendered in an
 * isolated preview of a captured HTML snapshot; the original website was never modified.
 */
${css || '/* no operations applied yet */'}
`;
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'cache-control': 'private, no-store',
        'content-disposition': `inline; filename="veyra-${
          variation.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 40) || 'variation'
        }.css"`,
      },
    });
  } catch (e) {
    return serverError(e, 'variation css');
  }
}
