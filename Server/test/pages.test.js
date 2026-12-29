import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { createPagesRouter } from '../src/routes/pages.routes.js';

let folder;
let dist;
const appWith = (adminPath) => express().use(createPagesRouter({ dist, adminPath }));

before(() => {
  folder = mkdtempSync(join(tmpdir(), 'pages-'));
  dist = `${folder}/`;
  mkdirSync(join(folder, 'assets'));
  writeFileSync(join(folder, 'assets', 'a.js'), '1');
  writeFileSync(join(folder, 'complaint.html'), 'THE FORM');
  writeFileSync(join(folder, 'index.html'), '<meta name="app-base" content="" />THE DASHBOARD');
});
after(() => rmSync(folder, { recursive: true, force: true }));

test('/ is the form, with the Turnstile policy', async () => {
  const res = await request(appWith('secret-word-1')).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /THE FORM/);
  assert.match(res.headers['content-security-policy'], /challenges\.cloudflare\.com/);
});

test('the dashboard is served only under the secret address, and is told that address', async () => {
  const app = appWith('secret-word-1');
  for (const path of ['/secret-word-1', '/secret-word-1/', '/secret-word-1/login']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, path);
    assert.match(res.text, /content="\/secret-word-1" \/>THE DASHBOARD/);
    assert.ok(!res.headers['content-security-policy']?.includes('cloudflare'));
  }
});

test('every other address is a 404 that does not reveal the dashboard', async () => {
  const app = appWith('secret-word-1');
  const paths = ['/index.html', '/login', '/dashboard', '/admin', '/complaint', '/complaint.html',
    '/secret-word', '/secret-word-12', '/x/secret-word-1', '/assets/', '/assets/../index.html', '/assets/%2e%2e/index.html'];
  for (const path of paths) {
    const res = await request(app).get(path);
    assert.ok([403, 404].includes(res.status), `${path}: ${res.status}`);
    assert.ok(!res.text.includes('THE DASHBOARD') && !res.text.includes('secret-word-1"'), path);
  }
  assert.equal((await request(app).get('/assets/a.js')).status, 200);
});

test('no secret address set: the form works and there is no dashboard', async () => {
  const app = appWith(undefined);
  assert.equal((await request(app).get('/')).status, 200);
  assert.equal((await request(app).get('/login')).status, 404);
  assert.equal((await request(app).get('/undefined')).status, 404);
});
