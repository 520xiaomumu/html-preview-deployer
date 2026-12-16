import { getIdentity } from '../../cursor/identity';
import { apiKeyIsValid } from './write-auth.ts';

type HeaderRequest = { headers: { get(name: string): string | null } };

// Vercel production has no CURSOR_APP_ID and keeps its existing preview behavior.
// On Grok Build, inactive HTML is visible only to a signed-in person or a valid write key.
export async function mayReadInactive(request: HeaderRequest) {
  if (!(process.env.CURSOR_APP_ID || '').trim()) return true;
  if (await apiKeyIsValid(request)) return true;
  const identity = await getIdentity(request);
  return identity.verified && identity.kind === 'person';
}
