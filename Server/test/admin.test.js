import { test, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

// Must be set before the app (and env.js) is imported. dotenv never overrides existing vars.
Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'test-key',
  JWT_SECRET: 'admin-test-secret-0123456789abcdef0123',
});

let app;
let supabase;
let auth;
let events;

const USERNAME = 'אביגיל ישראלי';
const PASSWORD = 'correct-password';
let passwordHash;

before(async () => {
  ({ default: app } = await import('../src/app.js'));
  ({ supabase } = await import('../src/config/supabase.js'));
  auth = await import('../src/services/auth.service.js');
  events = await import('../src/services/complaintEvents.js');
  passwordHash = await auth.hashPassword(PASSWORD);
});

// Fake admins table: supabase.from('admins').select().eq('username', v).maybeSingle()
let adminQueries;
let rpcCalls;
let rpcResult;
const ROW = {
  id: 7,
  submittedAt: '2026-12-09T08:42:00',
  incidentDate: '2026-12-09',
  customerId: '000000018',
  customerPhone: '0500000101',
  callerPhone: '0500000101',
  waitingStop: { code: 21154, name: 'תחנה מרכזית ירושלים' },
  line: '12',
  operator: 'אגד',
  originStop: { code: 1, name: 'א' },
  destinationStop: { code: 2, name: 'ב' },
  plannedDepartureAt: '2026-12-09T07:55:00',
  reason: { id: 2, description: 'יציאה מאוחרת' },
  actualArrivalAt: '2026-12-09T08:31:00',
  plannedArrivalAt: '2026-12-09T08:05:00',
};
const OPTIONS = {
  lines: ['12'],
  operators: ['אגד'],
  reasons: [
    { id: 1, description: 'אי יציאה', isActive: true },
    { id: 2, description: 'יציאה מאוחרת', isActive: true },
    { id: 3, description: 'דילוג על תחנה', isActive: true },
  ],
};

beforeEach(() => {
  mock.restoreAll();
  adminQueries = [];
  rpcCalls = [];
  rpcResult = { total: 1, stats: [{ reasonId: 2, count: 1 }], rows: [ROW] };
  mock.method(supabase, 'from', (table) => {
    const builder = {
      select: () => builder,
      eq: (col, val) => (adminQueries.push([table, col, val]), builder),
      single: async () => ({ data: { id: Number(adminQueries.at(-1)[2]) }, error: null }),
      maybeSingle: async () => {
        const [, , val] = adminQueries.at(-1);
        return { data: val === USERNAME ? { id: 1, username: USERNAME, password_hash: passwordHash } : null, error: null };
      },
    };
    return builder;
  });
  mock.method(supabase, 'rpc', async (fn, params) => {
    rpcCalls.push([fn, params]);
    if (fn === 'admin_complaint_filter_options') return { data: OPTIONS, error: null };
    return { data: rpcResult, error: null };
  });
});

const login = (username = USERNAME, password = PASSWORD) =>
  request(app).post('/api/auth/login').send({ username, password });

const tokenFor = async () => (await login()).body.data.token;

test('login: Hebrew username with a space -> 200, httpOnly cookie, 8 hour token', async () => {
  const res = await login();
  assert.equal(res.status, 200);
  assert.equal(res.body.data.username, USERNAME);
  const cookie = res.headers['set-cookie'][0];
  assert.match(cookie, /^admin_token=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Path=\/api/);
  const hours = (new Date(res.body.data.expiresAt) - Date.now()) / 3600e3;
  assert.ok(hours > 7.99 && hours <= 8, `expires in ${hours} h`);
});

test('login: extra spaces around the username are ignored', async () => {
  assert.equal((await login(`  אביגיל   ישראלי `)).status, 200);
  assert.equal(adminQueries.at(-1)[2], USERNAME);
});

test('login: wrong password and unknown user -> same 401', async () => {
  const wrong = await login(USERNAME, 'nope');
  const unknown = await login('someone', PASSWORD);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.body.message, unknown.body.message);
  assert.equal(wrong.headers['set-cookie'], undefined);
});

test('login: missing fields -> 400', async () => {
  assert.equal((await request(app).post('/api/auth/login').send({ username: USERNAME })).status, 400);
});

test('protected routes without a token -> 401', async () => {
  for (const path of ['/api/complaints', '/api/complaints/export', '/api/complaints/filters',
    '/api/complaints/since', '/api/complaints/stream', '/api/auth/me', '/api/users']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 401, path);
  }
});

test('forged and expired tokens -> 401', async () => {
  const jwt = (await import('jsonwebtoken')).default;
  const forged = jwt.sign({ username: USERNAME }, 'another-secret-0123456789abcdef0123', { subject: '1' });
  const expired = jwt.sign({ username: USERNAME, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET, { subject: '1' });
  for (const token of [forged, expired, 'garbage']) {
    const res = await request(app).get('/api/complaints').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 401);
  }
});

test('cookie works as well as the Bearer header; /me returns the username', async () => {
  const res = await login();
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
  assert.equal(me.status, 200);
  assert.equal(me.body.data.username, USERNAME);
});

test('logout clears the cookie', async () => {
  const res = await request(app).post('/api/auth/logout');
  assert.equal(res.status, 204);
  assert.match(res.headers['set-cookie'][0], /admin_token=;.*Expires=Thu, 01 Jan 1970/);
});

test('list: defaults (page 1, 20 rows, newest submitted first) and stats for every reason', async () => {
  const res = await request(app).get('/api/complaints').set('Authorization', `Bearer ${await tokenFor()}`);
  assert.equal(res.status, 200);
  const [fn, params] = rpcCalls.find(([f]) => f === 'admin_search_complaints');
  assert.equal(fn, 'admin_search_complaints');
  assert.equal(params.p_sort, 'submittedAt');
  assert.equal(params.p_dir, 'desc');
  assert.equal(params.p_limit, 20);
  assert.equal(params.p_offset, 0);
  assert.deepEqual(res.body.data.stats, {
    total: 1,
    byReason: [
      { reasonId: 1, description: 'אי יציאה', count: 0 },
      { reasonId: 2, description: 'יציאה מאוחרת', count: 1 },
      { reasonId: 3, description: 'דילוג על תחנה', count: 0 },
    ],
  });
  assert.deepEqual(res.body.data.rows, [ROW]);
});

test('list: filters, sort and paging reach the database function', async () => {
  const token = await tokenFor();
  const res = await request(app)
    .get('/api/complaints')
    .query({
      line: '12', operator: 'אגד', departureTimeFrom: '22:00', departureTimeTo: '02:00',
      customerId: '1234', customerPhone: '050-12', problemDateFrom: '2026-11-09', problemDateTo: '2026-12-09',
      submittedFrom: '2026-12-01', submittedTo: '2026-12-09', reasonId: '2',
      sortBy: 'line', sortDir: 'asc', page: '3', pageSize: '50',
    })
    .set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
  const [, p] = rpcCalls.find(([f]) => f === 'admin_search_complaints');
  assert.deepEqual(p, {
    p_line: '12', p_operator: 'אגד', p_departure_from: '22:00', p_departure_to: '02:00',
    p_customer_id: '1234', p_customer_phone: '05012', p_problem_from: '2026-11-09', p_problem_to: '2026-12-09',
    p_submitted_from: '2026-12-01', p_submitted_to: '2026-12-09', p_reason_id: 2,
    p_sort: 'line', p_dir: 'asc', p_limit: 50, p_offset: 100,
  });
});

test('list: invalid values -> 400', async () => {
  const token = await tokenFor();
  for (const query of [{ pageSize: '15' }, { sortBy: 'password_hash' }, { problemDateFrom: '2026-02-30' },
    { departureTimeFrom: '25:00' }, { customerId: 'abc' }, { unknown: '1' }]) {
    const res = await request(app).get('/api/complaints').query(query).set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 400, JSON.stringify(query));
  }
});

test('export: no paging, same filters', async () => {
  const res = await request(app)
    .get('/api/complaints/export')
    .query({ reasonId: '2' })
    .set('Authorization', `Bearer ${await tokenFor()}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.truncated, false);
  const [, p] = rpcCalls.find(([f]) => f === 'admin_search_complaints');
  assert.equal(p.p_reason_id, 2);
  assert.equal(p.p_offset, 0);
  assert.equal(p.p_limit, 50000);
});

test('since: rows after the given id, oldest first', async () => {
  const res = await request(app)
    .get('/api/complaints/since')
    .query({ afterId: '5' })
    .set('Authorization', `Bearer ${await tokenFor()}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.lastId, 7);
  const [, p] = rpcCalls.find(([f]) => f === 'admin_search_complaints');
  assert.equal(p.p_after_id, 5);
  assert.equal(p.p_sort, 'id');
  assert.equal(p.p_dir, 'asc');
});

test('stream: ready event, then a published complaint arrives as a table row', async () => {
  const token = await tokenFor();
  const server = app.listen(0);
  const { port } = server.address();
  const controller = new AbortController();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/complaints/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/event-stream/);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
    };
    await readUntil('event: ready');
    assert.equal(events.listenerCount(), 1);
    await events.publishComplaintCreated(7);
    await readUntil('event: complaint');
    await readUntil('}\n\n');
    const data = text.split('event: complaint\n')[1].split('\n').find((l) => l.startsWith('data: '));
    assert.deepEqual(JSON.parse(data.slice(6)), ROW);
    const [, p] = rpcCalls.find(([f]) => f === 'admin_search_complaints');
    assert.equal(p.p_complaint_id, 7);
  } finally {
    controller.abort();
    await new Promise((r) => setTimeout(r, 50));
    server.closeAllConnections?.();
    server.close();
  }
  assert.equal(events.listenerCount(), 0);
});

test('publish without open dashboards reads nothing', async () => {
  await events.publishComplaintCreated(7);
  assert.equal(rpcCalls.length, 0);
});

test('users: valid token + numeric id reaches the service (id is no longer a UUID)', async () => {
  const res = await request(app).get('/api/users/41').set('Authorization', `Bearer ${await tokenFor()}`);
  assert.equal(res.status, 200);
  assert.deepEqual(adminQueries.at(-1), ['users', 'id', 41]);
});

test('channel filter: sent only when set, wrong value -> 400', async () => {
  const auth = `Bearer ${await tokenFor()}`;
  const get = (q) => request(app).get('/api/complaints').query(q).set('Authorization', auth);
  assert.equal((await get({ channel: 'web', sortBy: 'channel' })).status, 200);
  const params = () => rpcCalls.filter(([fn]) => fn === 'admin_search_complaints').at(-1)[1];
  assert.equal(params().p_channel, 'web');
  assert.equal(params().p_sort, 'channel');
  await get({});
  assert.ok(!('p_channel' in params()));
  assert.equal((await get({ channel: 'fax' })).status, 400);
});
