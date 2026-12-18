/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { parseKeys } from '../core/auth.mjs';
import { createArus } from '../edge/server.mjs';

async function boot(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'arus-'));
  const { server, store } = await createArus({ dataDir, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { store, base: `http://127.0.0.1:${server.address().port}` };
}

test('upload, dedupe, serve with etag and range', async (t) => {
  const { base } = await boot(t);
  const body = Buffer.from('hello arus, hello cdn');
  const up = await fetch(`${base}/api/files/hello.txt`, { method: 'PUT', body });
  assert.equal(up.status, 201);
  const record = await up.json();
  assert.match(record.url, /\/f\/[a-f0-9]{16}\/hello\.txt$/);

  const again = await fetch(`${base}/api/files/copy.txt`, { method: 'PUT', body });
  const dup = await again.json();
  assert.equal(dup.id, record.id);
  assert.equal(dup.deduped, true);

  const got = await fetch(record.url);
  assert.equal(got.status, 200);
  assert.equal(await got.text(), body.toString());
  assert.match(got.headers.get('cache-control'), /immutable/);
  const etag = got.headers.get('etag');

  const cached = await fetch(record.url, { headers: { 'if-none-match': etag } });
  assert.equal(cached.status, 304);

  const ranged = await fetch(record.url, { headers: { range: 'bytes=6-9' } });
  assert.equal(ranged.status, 206);
  assert.equal(await ranged.text(), 'arus');
  assert.equal(ranged.headers.get('content-range'),
               `bytes 6-9/${body.length}`);
});

test('api keys gate uploads and admin actions', async (t) => {
  const keys = parseKeys('bot:upload-secret:upload,me:admin-secret:admin');
  const { base } = await boot(t, { keys });
  const noKey = await fetch(`${base}/api/files/a.txt`,
    { method: 'PUT', body: 'x' });
  assert.equal(noKey.status, 401);

  const up = await fetch(`${base}/api/files/a.txt`, {
    method: 'PUT', body: 'x',
    headers: { authorization: 'Bearer upload-secret' },
  });
  assert.equal(up.status, 201);
  const { id } = await up.json();

  const delAsUploader = await fetch(`${base}/api/files/${id}`, {
    method: 'DELETE', headers: { authorization: 'Bearer upload-secret' },
  });
  assert.equal(delAsUploader.status, 401);
  const delAsAdmin = await fetch(`${base}/api/files/${id}`, {
    method: 'DELETE', headers: { authorization: 'Bearer admin-secret' },
  });
  assert.equal(delAsAdmin.status, 200);
});

test('private files need a signed link', async (t) => {
  const keys = parseKeys('me:admin-secret:admin');
  const { base } = await boot(t, { keys, signingSecret: 'test-secret' });
  const auth = { authorization: 'Bearer admin-secret' };
  const up = await fetch(`${base}/api/files/secret.txt`, {
    method: 'PUT', body: 'classified',
    headers: { ...auth, 'x-arus-visibility': 'private' },
  });
  const record = await up.json();
  assert.equal((await fetch(record.url)).status, 403);

  const sign = await fetch(`${base}/api/files/${record.id}/sign`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ ttlMinutes: 5 }),
  });
  const { url } = await sign.json();
  const got = await fetch(url);
  assert.equal(got.status, 200);
  assert.equal(await got.text(), 'classified');
  assert.match(got.headers.get('cache-control'), /no-store/);
});

test('scriptable uploads are served sandboxed', async (t) => {
  const { base } = await boot(t);
  const up = await fetch(`${base}/api/files/page.html`,
    { method: 'PUT', body: '<script>alert(1)</script>' });
  const { url } = await up.json();
  const got = await fetch(url);
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
});

test('rename, search, expiry prune, size limit', async (t) => {
  const { base, store } = await boot(t, { maxBytes: 16 });
  const tooBig = await fetch(`${base}/api/files/big.bin`,
    { method: 'PUT', body: Buffer.alloc(64) });
  assert.equal(tooBig.status, 413);

  const up = await fetch(`${base}/api/files/old-name.txt`,
    { method: 'PUT', body: 'data' });
  const { id } = await up.json();
  const renamed = await fetch(`${base}/api/files/${id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'new-name.txt', ttlHours: -1 }),
  });
  assert.equal((await renamed.json()).name, 'new-name.txt');

  const list = await (await fetch(`${base}/api/files?q=new-name`)).json();
  assert.equal(list.length, 1);

  // Force expiry in the past and prune.
  store.files[id].expiresAt = Date.now() - 1000;
  assert.equal(await store.pruneExpired(), 1);
  assert.equal(store.get(id), null);
});
