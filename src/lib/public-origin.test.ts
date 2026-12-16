import assert from 'node:assert/strict';
import test from 'node:test';
import { GROK_APP_ORIGIN, isSameSiteBrowserRequest, requestPublicOrigin, resolveAppOrigin } from './public-origin.ts';

test('same-site browser checks do not compare the public origin to the forwarded host', () => {
  assert.equal(isSameSiteBrowserRequest({ fetchSite: 'same-origin', origin: 'https://app.example' }), true);
  assert.equal(isSameSiteBrowserRequest({ fetchSite: 'none', origin: null }), true);
  assert.equal(isSameSiteBrowserRequest({ fetchSite: 'cross-site', origin: 'https://app.example' }), false);
  assert.equal(isSameSiteBrowserRequest({ fetchSite: null, origin: 'https://app.example' }), true);
  assert.equal(isSameSiteBrowserRequest({ fetchSite: null, origin: null }), false);
  assert.equal(isSameSiteBrowserRequest({ fetchSite: null, origin: 'null' }), false);
});

test('public links use the browser origin only when the referer agrees', () => {
  const grok = requestPublicOrigin({
    fetchSite: 'same-origin',
    origin: 'https://app.example',
    referer: 'https://app.example/deploy',
    fallbackOrigin: 'https://internal.example',
  });
  assert.equal(grok, 'https://app.example');

  const spoofed = requestPublicOrigin({
    fetchSite: 'same-origin',
    origin: 'https://evil.example',
    referer: 'https://app.example/deploy',
    fallbackOrigin: 'https://www.htmlcode.fun',
  });
  assert.equal(spoofed, 'https://www.htmlcode.fun');

  const apiClient = requestPublicOrigin({
    fetchSite: null,
    origin: 'https://evil.example',
    referer: 'https://evil.example/',
    fallbackOrigin: 'https://www.htmlcode.fun',
  });
  assert.equal(apiClient, 'https://www.htmlcode.fun');
});

test('Grok Build links use the published app origin and Vercel keeps the request host', () => {
  assert.equal(resolveAppOrigin({
    fetchSite: null,
    origin: null,
    referer: null,
    fallbackOrigin: 'https://internal.example',
    cursorAppId: 'app_123',
  }), GROK_APP_ORIGIN);
  assert.equal(resolveAppOrigin({
    fetchSite: 'same-origin',
    origin: 'https://www.htmlcode.fun',
    referer: 'https://www.htmlcode.fun/deploy',
    fallbackOrigin: 'https://www.htmlcode.fun',
    vercel: '1',
    cursorAppId: 'app_123',
  }), 'https://www.htmlcode.fun');
});
