import assert from 'node:assert/strict';
import test from 'node:test';
import { isSameSiteBrowserRequest, requestPublicOrigin } from './public-origin.ts';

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
