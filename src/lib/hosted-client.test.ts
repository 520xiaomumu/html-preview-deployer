import assert from 'node:assert/strict';
import test from 'node:test';

process.env.HOSTED_PG_MEMORY = '1';
process.env.DATA_BACKEND = 'postgres';
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
delete process.env.CURSOR_APP_ID;

test('hosted database stores HTML, lists it, serves it, and keeps a liked page', async () => {
  const { postDeploy } = await import('./deploy-service.ts');
  const { createHostedClient } = await import('./hosted-client.ts');
  const { runHostedCleanup } = await import('./hosted-cleanup.ts');
  const { getStoragePathFromFilePath } = await import('./storage.ts');
  const client = createHostedClient();
  const html = '<!doctype html><html><body><h1>Hosted preview</h1></body></html>';
  const result = await postDeploy({
    supabase: client,
    contentType: 'application/json',
    rawBody: JSON.stringify({
      filename: 'index.html',
      content: html,
      description: 'hosted smoke',
      enableCustomCode: true,
      customCode: 'hosted-page',
    }),
    publicOrigin: 'http://127.0.0.1:3000',
    createQrPng: async () => new Uint8Array([137, 80, 78, 71]),
  });

  assert.equal(result.status, 200, JSON.stringify(result.json));
  assert.equal(result.json?.code, 'hosted-page');
  assert.match(String(result.json?.url), /\/s\/hosted-page$/);

  const listed = await client.from('deployments').select('*').eq('code', 'hosted-page').maybeSingle();
  assert.equal(listed.error, null);
  assert.equal(listed.data?.filename, 'index.html');
  assert.equal(Number(listed.data?.version_count), 1);

  const storagePath = getStoragePathFromFilePath(listed.data?.file_path, 'hosted-page');
  const downloaded = await client.storage.from('deployments').download(storagePath);
  assert.equal(downloaded.error, null);
  const streamed = await new Response(downloaded.data.stream()).text();
  assert.match(streamed, /Hosted preview/);

  const versions = await client.from('deployment_versions').select('id').eq('deployment_id', listed.data.id);
  const liked = await client.rpc('increment_deployment_version_like_count', {
    target_version_id: versions.data[0].id,
  });
  assert.equal(liked.error, null);
  assert.equal(Number(liked.data[0].deployment_like_count), 1);

  const stale = await client.from('deployments').insert({
    code: 'stale-page',
    title: 'stale',
    filename: 'stale.html',
    file_path: '/api/hosted-files/deployments/html/stale-page/v1-1.html',
    qr_code_path: '/api/hosted-files/deployments/qrcodes/stale-page.png',
    status: 'active',
    like_count: 0,
    version_count: 1,
  }).select('id').single();
  assert.equal(stale.error, null);

  const cleaned = await runHostedCleanup();
  assert.equal(cleaned.deletedCount, 1);
  const kept = await client.from('deployments').select('code').eq('code', 'hosted-page').maybeSingle();
  const removed = await client.from('deployments').select('code').eq('code', 'stale-page').maybeSingle();
  assert.equal(kept.data?.code, 'hosted-page');
  assert.equal(removed.data, null);
});
