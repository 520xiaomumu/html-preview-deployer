import { getIdentity, requireIdentity, type VerifiedIdentity } from '../../cursor/identity';
import { jsonError } from '@/lib/api-response';
import { usesSupabaseBackend } from '@/lib/data-backend';

type ViewerRequest = Parameters<typeof requireIdentity>[0];

// Private Grok Build hosting already signs the viewer in. This check runs only
// there, so the Vercel production app keeps its current open API.
export async function requireCursorViewer(request: ViewerRequest): Promise<VerifiedIdentity | Response | null> {
  if (!process.env.CURSOR_APP_ID) return null;
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  return identity;
}

// Public visitors have no identity header. A missing header is anonymous;
// a present but invalid token is still rejected.
export async function optionalCursorViewer(request: ViewerRequest): Promise<VerifiedIdentity | Response | null> {
  if (!process.env.CURSOR_APP_ID) return null;
  const identity = await getIdentity(request);
  if (identity.verified) return identity;
  if (identity.reason === 'missing_header') return null;
  return new Response(JSON.stringify({ error: 'unauthorized', reason: identity.reason }), {
    status: 401,
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
  });
}

export function cursorAppDeleteBlockedResponse() {
  if (!process.env.CURSOR_APP_ID || !usesSupabaseBackend()) return null;
  return jsonError({
    status: 403,
    code: 'TEST_COPY_DELETE_DISABLED',
    message: '测试副本不会删除 Supabase 里的页面或版本，避免误删生产数据。',
  });
}
