'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../server');

const handler = createHandler();

// Call the request handler directly, with no network socket.
function request(url, method = 'GET') {
  return new Promise((resolve) => {
    const res = {
      status: 0, headers: {},
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { resolve({ status: this.status, headers: this.headers, body: body ? body.toString() : '' }); },
    };
    handler({ method, url }, res);
  });
}

test('term types endpoint', async () => {
  const res = await request('/api/term-types');
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.body).termTypes.length, 19);
});

test('path endpoint, both modes, case-insensitive', async () => {
  const one = JSON.parse((await request('/api/path?from=sbd')).body);
  assert.deepEqual(one.defaultPath, ['SBD', 'SCDC', 'IN']);
  assert.equal(one.mode, 'default');
  const all = JSON.parse((await request('/api/path?from=SBD&mode=all')).body);
  assert.ok(all.routes.length > one.routes.length);
  const odd = JSON.parse((await request('/api/path?from=SBD&mode=whatever')).body);
  assert.equal(odd.mode, 'default');
});

test('bad requests are refused cleanly', async () => {
  assert.equal((await request('/api/path?from=XYZ')).status, 404);
  assert.equal((await request('/api/path')).status, 404);
  assert.equal((await request('/api/nope')).status, 404);
  assert.equal((await request('/api/term-types', 'POST')).status, 405);
});

test('static files are served with safe headers, and nothing outside public/', async () => {
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['Content-Type'], /text\/html/);
  assert.match(page.headers['Content-Security-Policy'], /default-src 'self'/);
  assert.equal(page.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal((await request('/app.js')).status, 200);
  assert.equal((await request('/styles.css')).status, 200);
  for (const url of ['/../server.js', '/..%2Fserver.js', '/%2e%2e/package.json', '/../data/graph.json', '/missing.js']) {
    assert.equal((await request(url)).status, 404, url);
  }
});

test('the favicon is served as SVG and PNG, and /favicon.ico falls back to the PNG', async () => {
  const svg = await request('/favicon.svg');
  assert.equal(svg.status, 200);
  assert.equal(svg.headers['Content-Type'], 'image/svg+xml');
  for (const url of ['/favicon-32.png', '/apple-touch-icon.png', '/favicon.ico']) {
    const res = await request(url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers['Content-Type'], 'image/png', url);
  }
});
