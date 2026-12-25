import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { PROVIDER_IDS } from '@/shared/contracts';
import { generateStudioContent } from '@/server/domain/ai-studio';
import { handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const RepurposeSchema = z.object({
  brief: z.string().min(10, 'Enter at least 10 characters for your content brief.').max(6000),
  tone: z.enum(['direct', 'editorial', 'conversational', 'analytical']).default('direct'),
  targetProviders: z.array(z.enum(PROVIDER_IDS)).min(1).max(9),
  cta: z.string().max(300).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const body = RepurposeSchema.parse(await readJson(req));
    const result = await generateStudioContent(body);
    return ok(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
