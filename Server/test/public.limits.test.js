import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

// Own file (own process): env.js is read once. The form is closed, with a low submit limit.
Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'test-key',
  PUBLIC_FORM_ENABLED: 'false',
  PUBLIC_SUBMIT_RATE_LIMIT: '2',
});

test('form closed -> 503 FORM_DISABLED on every public route', async () => {
  const { default: app } = await import('../src/app.js');
  for (const path of ['form', 'stops?q=abc', 'trips']) {
    const res = await request(app).get(`/api/public/${path}`);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'FORM_DISABLED');
  }
  assert.equal((await request(app).post('/api/public/complaints').send({})).body.code, 'FORM_DISABLED');
});

test('submit limit per IP -> 429 RATE_LIMITED with Retry-After', async () => {
  const { publicSubmitLimiter } = await import('../src/middlewares/publicLimiter.js');
  const { default: express } = await import('express');
  const app = express().post('/', publicSubmitLimiter, (req, res) => res.sendStatus(201));
  await request(app).post('/');
  await request(app).post('/');
  const res = await request(app).post('/');
  assert.equal(res.status, 429);
  assert.equal(res.body.code, 'RATE_LIMITED');
  assert.ok(Number(res.headers['retry-after']) > 0);
});
