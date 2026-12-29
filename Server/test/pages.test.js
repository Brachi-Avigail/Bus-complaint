import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { createPagesRouter } from '../src/routes/pages.routes.js';

let folder;
const appWith = (adminPath) => express().use(createPagesRouter({ dist: `${folder}/`, adminPath }));

before(() => {
  folder = mkdtempSync(join(tmpdir(), 'pages-'));
  mkdirSync(join(folder, 'assets'));
  writeFileSync(join(folder, 'assets', 'a.js'), '1');
  writeFileSync(join(folder, 'index.html'), '<meta name="app-base" content="" />THE DASHBOARD');
});
after(() => rmSync(folder, { recursive: true, force: true }));

test('the dashboard is served under the secret address, and is told that address', async () => {
  const app = appWith('secret-word-1');
  for (const path of ['/secret-word-1', '/secret-word-1/', '/secret-word-1/login']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, path);
    assert.match(res.text, /content="\/secret-word-1" \/>THE DASHBOARD/);
  }
  assert.equal((await request(app).get('/assets/a.js')).status, 200);
});

test('every other address is a 404 that does not reveal the dashboard', async () => {
  const app = appWith('secret-word-1');
  const paths = ['/', '/index.html', '/login', '/dashboard', '/admin', '/secret-word', '/secret-word-12',
    '/x/secret-word-1', '/assets/', '/assets/../index.html', '/assets/%2e%2e/index.html'];
  for (const path of paths) {
    const res = await request(app).get(path);
    assert.ok([403, 404].includes(res.status), `${path}: ${res.status}`);
    assert.ok(!res.text.includes('THE DASHBOARD'), path);
  }
});

test('no secret address set: the dashboard stays at /, API paths keep their 404', async () => {
  const app = appWith(undefined);
  for (const path of ['/', '/login']) assert.match((await request(app).get(path)).text, /content="" \/>THE DASHBOARD/);
  for (const path of ['/api/x', '/yemot/x', '/health/x']) assert.equal((await request(app).get(path)).status, 404);
});
