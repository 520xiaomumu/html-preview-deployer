import { clientAttemptKey, attemptAllowed, recordFailedAttempt } from './attempt-limit.ts';
import { readBearerOrApiKey, secretsMatch } from './secret-compare.ts';

export function hostedWritesNeedApiKey(env: Record<string, string | undefined> = process.env) {
  return !(env.VERCEL || '').trim();
}

export async function writeAuthFailure(request: { headers: { get(name: string): string | null } }) {
  if (!hostedWritesNeedApiKey()) return null;
  const expected = (process.env.HTMLCODE_API_KEY || '').trim();
  if (!expected) {
    return {
      status: 503,
      error: '上架接口还没有配置 HTMLCODE_API_KEY。',
      errorCode: 'API_KEY_UNCONFIGURED',
    };
  }
  const attemptKey = clientAttemptKey(request, 'api-key');
  if (!attemptAllowed(attemptKey)) {
    return {
      status: 429,
      error: '密钥尝试过多，请稍后再试。',
      errorCode: 'API_KEY_RATE_LIMITED',
    };
  }
  const provided = readBearerOrApiKey(request);
  if (!provided || !(await secretsMatch(provided, expected))) {
    recordFailedAttempt(attemptKey);
    return {
      status: 401,
      error: '写请求需要 Authorization: Bearer <HTMLCODE_API_KEY>。',
      errorCode: 'API_KEY_REQUIRED',
    };
  }
  return null;
}
