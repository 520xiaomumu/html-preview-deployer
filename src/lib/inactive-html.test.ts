import assert from 'node:assert/strict';
import test from 'node:test';
import { storedHtmlIsPublic } from './deploy-service.ts';

test('inactive HTML stays hidden unless the caller is allowed to preview it', () => {
  assert.equal(storedHtmlIsPublic({ deploymentStatus: 'inactive', versionStatus: 'active' }), false);
  assert.equal(storedHtmlIsPublic({ deploymentStatus: 'active', versionStatus: 'inactive' }), false);
  assert.equal(storedHtmlIsPublic({ deploymentStatus: 'active', versionStatus: 'active' }), true);
  assert.equal(storedHtmlIsPublic({
    deploymentStatus: 'inactive',
    versionStatus: 'inactive',
    allowInactive: true,
  }), true);
});
