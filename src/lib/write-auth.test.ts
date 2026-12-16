import assert from 'node:assert/strict';
import test from 'node:test';
import { clearFailedAttempts, recordFailedAttempt } from './attempt-limit.ts';
import { hostedWritesNeedApiKey, writeAuthFailure } from './write-auth.ts';

const env = {
  CURSOR_APP_ID: 'app_test',
  VERCEL: '1',
  HTMLCODE_API_KEY: 'correct-key',
};

function request(key?: string) {
  return {
    headers: {
      get(name: string) {
        if (name.toLowerCase() === 'authorization' && key) return `Bearer ${key}`;
        return null;
      },
    },
  };
}

test('Grok Build requires the write key even when VERCEL is set', () => {
  assert.equal(hostedWritesNeedApiKey({ CURSOR_APP_ID: 'app_test', VERCEL: '1' }), true);
  assert.equal(hostedWritesNeedApiKey({ VERCEL: '1' }), false);
  assert.equal(hostedWritesNeedApiKey({}), true);
});

test('a correct API key still passes after the failure counter is exhausted', async () => {
  clearFailedAttempts();
  for (let attempt = 0; attempt < 8; attempt += 1) recordFailedAttempt('api-key');

  const allowed = await writeAuthFailure(request('correct-key'), env);
  const blocked = await writeAuthFailure(request('wrong-key'), env);
  assert.equal(allowed, null);
  assert.equal(blocked?.status, 429);
  clearFailedAttempts();
});
