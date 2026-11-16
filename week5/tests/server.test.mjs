import test from 'node:test';
import assert from 'node:assert/strict';
import { createTraceServer } from '../scripts/server.mjs';

test('real HTTP entry serves assets, lists examples, and restricts filesystem/method access', async () => {
  const server = createTraceServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const path of ['/', '/app.js', '/styles.css', '/trace.js', '/examples/demo.json', '/examples/real-pi.json']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(response.headers.get('content-security-policy').includes("default-src 'self'"));
    }
    const entries = await (await fetch(base + '/api/traces')).json();
    assert.ok(entries.some(entry => entry.url === '/examples/demo.json'));
    assert.ok(entries.some(entry => entry.url === '/examples/real-pi.json'));
    for (const path of ['/package.json', '/.env', '/output/foo.events.jsonl', '/output/foo.session.jsonl', '/%2e%2e%2fpackage.json', '/scripts/server.mjs']) assert.equal((await fetch(base + path)).status, 404, path);
    assert.equal((await fetch(base + '/%GG')).status, 400);
    const head = await fetch(base, { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(await head.text(), '');
    assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
