import { attemptAllowed, attemptScope, recordFailedAttempt } from './attempt-limit.ts';
import { readBearerOrApiKey, secretsMatch } from './secret-compare.ts';

export function hostedWritesNeedApiKey(env: Record<string, string | undefined> = process.env) {
  // The Grok Build host can set VERCEL. A published app still has CURSOR_APP_ID,
  // and those writes always need the API key. Vercel production leaves CURSOR_APP_ID unset.
  if ((env.CURSOR_APP_ID || '').trim()) return true;
  return !(env.VERCEL || '').trim();
}

export async function apiKeyIsValid(
  request: { headers: { get(name: string): string | null } },
  env: Record<string, string | undefined> = process.env,
) {
  const expected = (env.HTMLCODE_API_KEY || '').trim();
  if (!expected) return false;
  const provided = readBearerOrApiKey(request);
  return Boolean(provided) && secretsMatch(provided, expected);
}

export async function writeAuthFailure(
  request: { headers: { get(name: string): string | null } },
  env: Record<string, string | undefined> = process.env,
) {
  if (!hostedWritesNeedApiKey(env)) return null;
  const expected = (env.HTMLCODE_API_KEY || '').trim();
  if (!expected) {
    return {
      status: 503,
      error: '上架接口还没有配置 HTMLCODE_API_KEY。',
      errorCode: 'API_KEY_UNCONFIGURED',
    };
  }
  const provided = readBearerOrApiKey(request);
  if (provided && await secretsMatch(provided, expected)) return null;
  const attemptKey = attemptScope('api-key');
  if (!attemptAllowed(attemptKey)) {
    return {
      status: 429,
      error: '密钥尝试过多，请稍后再试。',
      errorCode: 'API_KEY_RATE_LIMITED',
    };
  }
  recordFailedAttempt(attemptKey);
  return {
    status: 401,
    error: '写请求需要 Authorization: Bearer <HTMLCODE_API_KEY>。',
    errorCode: 'API_KEY_REQUIRED',
  };
}
