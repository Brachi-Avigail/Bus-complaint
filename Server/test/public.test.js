import { test, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { israelLocalNow, shiftLocal } from '../src/services/departureTime.js';

// Must be set before the app (and env.js) is imported. dotenv never overrides existing vars.
Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'test-key',
  PUBLIC_FORM_ENABLED: 'true',
  TURNSTILE_SITE_KEY: 'site-key',
  TURNSTILE_SECRET_KEY: 'captcha-secret',
  PUBLIC_IVR_PHONE: '',
  MAIL_API_KEY: 'mail-key',
  MAIL_FROM: 'form@example.com',
  PUBLIC_RATE_LIMIT: '1000',
  PUBLIC_SUBMIT_RATE_LIMIT: '1000',
  TRUST_PROXY: '1',
});

let app;
let supabase;
let clearReasonsCache;
let onComplaintCreated;
before(async () => {
  ({ default: app } = await import('../src/app.js'));
  ({ supabase } = await import('../src/config/supabase.js'));
  ({ clearReasonsCache } = await import('../src/services/reasons.service.js'));
  ({ onComplaintCreated } = await import('../src/services/complaintEvents.js'));
});

const YESTERDAY = shiftLocal(israelLocalNow(), -1).slice(0, 10);
const trip = (direction_id, time, to) => ({
  trip_key: 10 + direction_id,
  service_date: YESTERDAY,
  origin_departure_at: `${YESTERDAY}T${time}:00`,
  direction_id,
  trip_headsign: null,
  agency_name: 'אגד',
  route_desc: '10480-1-#',
  route_long_name: `מוצא<->${to}-1#`,
});

let trips;
let covered;
let rpcCalls;
let submitResult;
let logs;
let http; // outgoing requests: captcha and mail
let captchaAnswer;
let mailAnswer;

beforeEach(() => {
  mock.restoreAll();
  clearReasonsCache();
  trips = [trip(0, '14:05', 'ירושלים')];
  covered = true;
  rpcCalls = [];
  submitResult = { data: [{ complaint_id: 77, created: true, user_created: true, duplicate: false }], error: null };
  logs = [];
  http = [];
  captchaAnswer = async () => ({ success: true });
  mailAnswer = async () => ({ ok: true, status: 200 });
  for (const m of ['log', 'error', 'warn']) mock.method(console, m, (...a) => logs.push(a.join(' ')));

  mock.method(globalThis, 'fetch', async (url, init) => {
    http.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
    if (String(url).includes('turnstile')) return { json: () => captchaAnswer() };
    return mailAnswer();
  });
  mock.method(supabase, 'from', (table) => {
    const f = {};
    const result = () => {
      if (table === 'complaint_reasons') {
        return [{ reason_id: 1, description: 'אי יציאה' }, { reason_id: 2, description: 'יציאה מאוחרת' }];
      }
      if (table === 'gtfs_routes') return f.route_short_name === '480' ? [{ route_id: 1, route_long_name: 'א<->ב-1#' }] : [];
      if (table === 'hist_days') return covered ? [{ service_date: YESTERDAY }] : [];
      if (table === 'hist_stop_trips') {
        const row = (stop_sequence, stop_code, stop_name, departure_sec, is_last_stop) =>
          ({ stop_sequence, stop_code, stop_name, departure_sec, pickup_type: 0, is_last_stop });
        return [row(1, 100, 'מוצא', 50700, false), row(5, 638, 'מחלף חמד', 52200, false), row(9, 200, 'יעד', 54000, true)];
      }
      if (f.ilike || (table === 'gtfs_stops' && f.search)) return f.rows ?? [];
      return f.stop_code === 638
        ? [{ stop_code: 638, stop_name: 'מחלף חמד', gtfs_pattern_stops: ['480', '59', '480א', '480', null].map((l) => ({
            gtfs_patterns: { gtfs_routes: { route_short_name: l } } })) }]
        : [];
    };
    const b = {
      ilike: (c, v) => {
        f.ilike = v;
        f.rows = [['אחמד', 1], ['מחלף חמד', 638], ['מחלף חמד', 638], ['חמד/כביש 1', 7]].map(([stop_name, stop_code]) => ({ stop_name, stop_code }));
        rpcCalls.push(['ilike', v]);
        return b;
      },
      maybeSingle: async () => ({ data: result()[0] ?? null, error: null }),
      then: (ok, bad) => Promise.resolve({ data: result(), error: null }).then(ok, bad),
    };
    for (const m of ['select', 'not', 'order', 'limit', 'or']) b[m] = () => b;
    for (const m of ['eq', 'in']) b[m] = (c, v) => ((f[c] = v), b);
    return b;
  });
  mock.method(supabase, 'rpc', async (fn, params) => {
    rpcCalls.push([fn, params]);
    if (fn === 'gtfs_trips_by_origin_departure') {
      const inWindow = (t) => t.origin_departure_at >= params.p_from && t.origin_departure_at <= params.p_to;
      return { data: trips.filter(inWindow), error: null };
    }
    if (fn === 'submit_complaint') return submitResult;
    return { data: { rows: [{ id: 77 }], total: 1, stats: [] }, error: null };
  });
});

const VALID = {
  date: YESTERDAY, stop: '638', line: '480', time: '14:05',
  directionId: 0, plannedDepartureAt: `${YESTERDAY}T14:05:00`,
  reasonId: 1, tz: '123456782', firstName: 'דוד', lastName: 'כהן', phone: '050-1234567',
  email: 'visitor@example.com', captchaToken: 'token', website: '',
};
const send = (changes = {}) => request(app).post('/api/public/complaints').send({ ...VALID, ...changes });
const stored = () => rpcCalls.filter(([fn]) => fn === 'submit_complaint').map(([, p]) => p);
const errorsOf = (res) => Object.fromEntries(res.body.errors.map((e) => [e.field, e.code]));
const PERSONAL = ['123456782', '1234567', 'דוד', 'כהן', 'visitor@'];
const assertNoPersonalData = () => {
  for (const value of PERSONAL) assert.ok(!logs.join('\n').includes(value), `log has ${value}`);
};

test('submit: stored with the web channel and the contact details -> 201', async () => {
  const res = await send();
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, { success: true, data: { complaintId: 77 } });
  assert.deepEqual(stored(), [{
    p_channel: 'web', p_call_id: null, p_tz: '123456782', p_phone: '0501234567', p_submitted_at: null,
    p_incident_date: YESTERDAY, p_line_number: '480',
    p_waiting_stop_code: 638, p_waiting_stop_name: 'מחלף חמד',
    p_origin_stop_code: 100, p_origin_stop_name: 'מוצא',
    p_destination_stop_code: 200, p_destination_stop_name: 'יעד',
    p_reason_id: 1, p_agency_name: 'אגד', p_planned_departure_at: `${YESTERDAY}T14:05:00`,
    p_route_desc: '10480-1-#', p_hist_trip_key: 10, p_planned_arrival_at: null, p_actual_arrival_at: null,
    p_first_name: 'דוד', p_last_name: 'כהן', p_email: 'visitor@example.com',
  }]);
  assertNoPersonalData();
});

test('submit: late departure stores both arrival times', async () => {
  assert.equal((await send({ reasonId: 2, arrivalTime: '14:50' })).status, 201);
  assert.equal(stored()[0].p_planned_arrival_at, `${YESTERDAY}T14:30:00`);
  assert.equal(stored()[0].p_actual_arrival_at, `${YESTERDAY}T14:50:00`);
});

test('submit: empty form -> every missing field at once, captcha not spent', async () => {
  const res = await request(app).post('/api/public/complaints').send({});
  assert.equal(res.status, 422);
  assert.equal(res.body.code, 'INVALID_FIELDS');
  const fields = ['date', 'stop', 'line', 'time', 'reason', 'tz', 'firstName', 'lastName', 'phone', 'email'];
  assert.deepEqual(errorsOf(res), Object.fromEntries(fields.map((f) => [f, 'REQUIRED'])));
  assert.equal(http.length, 0);
});

test('submit: wrong details are reported together, nothing is stored', async () => {
  const res = await send({ tz: '123456789', phone: '12', email: 'a@b', firstName: '--', line: '99', reasonId: 9 });
  assert.deepEqual(errorsOf(res), {
    line: 'LINE_NOT_AT_STOP', reason: 'REASON_INACTIVE', tz: 'INVALID_ID', firstName: 'NAME_INVALID',
    phone: 'PHONE_INVALID', email: 'EMAIL_INVALID',
  });
  assert.equal(stored().length, 0);
  assertNoPersonalData();
});

for (const [name, changes, field, code] of [
  ['old date', { date: '2020-01-01' }, 'date', 'DATE_OUT_OF_RANGE'],
  ['impossible date', { date: '2026-02-30' }, 'date', 'DATE_INVALID'],
  ['bad stop number', { stop: 'abc' }, 'stop', 'STOP_INVALID'],
  ['unknown stop', { stop: '999' }, 'stop', 'STOP_NOT_FOUND'],
  ['bad time', { time: '25:00' }, 'time', 'TIME_INVALID'],
  ['no trip at the time', { time: '03:00' }, 'time', 'NO_TRIP'],
  ['another trip than the one shown', { plannedDepartureAt: `${YESTERDAY}T14:06:00` }, 'direction', 'TRIP_CHANGED'],
  ['late without arrival', { reasonId: 2 }, 'arrival', 'REQUIRED'],
  ['late with a bad arrival', { reasonId: 2, arrivalTime: '99:99' }, 'arrival', 'ARRIVAL_INVALID'],
]) {
  test(`submit: ${name} -> only ${field} ${code}`, async () => {
    const res = await send(changes);
    assert.equal(res.status, 422);
    assert.deepEqual(errorsOf(res), { [field]: code });
  });
}

test('submit: future time and future arrival', async () => {
  const tomorrow = shiftLocal(israelLocalNow(), 1);
  assert.deepEqual(errorsOf(await send({ date: tomorrow.slice(0, 10) })), { date: 'DATE_OUT_OF_RANGE' });
  const today = israelLocalNow().slice(0, 10);
  if (israelLocalNow().slice(11, 16) < '23:58') {
    assert.deepEqual(errorsOf(await send({ date: today, time: '23:59' })), { time: 'TIME_IN_FUTURE' });
  }
});

test('submit: no schedule for the date -> date', async () => {
  covered = false;
  trips = [];
  assert.deepEqual(errorsOf(await send()), { date: 'SCHEDULE_UNAVAILABLE' });
});

test('submit: two directions -> the direction must be chosen', async () => {
  trips = [trip(0, '14:05', 'ירושלים'), trip(1, '14:06', 'תל אביב')];
  const res = await send({ directionId: undefined, plannedDepartureAt: undefined });
  assert.deepEqual(errorsOf(res), { direction: 'DIRECTION_REQUIRED' });
  assert.equal((await send({ directionId: 1, plannedDepartureAt: `${YESTERDAY}T14:06:00` })).status, 201);
  assert.equal(stored()[0].p_hist_trip_key, 11);
});

test('submit: duplicate -> 409 without the number of the stored complaint, no email', async () => {
  submitResult = { data: [{ complaint_id: 55, created: false, user_created: false, duplicate: true }], error: null };
  const res = await send();
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, { success: false, message: 'DUPLICATE', code: 'DUPLICATE' });
  assert.ok(!http.some((c) => c.url.includes('resend')));
});

test('submit: database failure -> 500 without details, nothing personal in the log', async () => {
  submitResult = { data: null, error: { message: 'boom', code: 'XX000', details: 'row (123456782, visitor@example.com)' } };
  const res = await send();
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { success: false, message: 'SERVER_ERROR', code: 'SERVER_ERROR' });
  assert.ok(logs.join('\n').includes('boom'));
  assertNoPersonalData();
});

test('captcha: rejected -> 403; provider down or our secret wrong -> 503; nothing stored', async () => {
  captchaAnswer = async () => ({ success: false, 'error-codes': ['timeout-or-duplicate'] });
  assert.equal((await send()).body.code, 'CAPTCHA_FAILED');
  captchaAnswer = async () => ({ success: false, 'error-codes': ['invalid-input-secret'] });
  assert.equal((await send()).body.code, 'CAPTCHA_UNAVAILABLE');
  captchaAnswer = async () => { throw new Error('timeout'); };
  const res = await send();
  assert.equal(res.status, 503);
  assert.equal((await send({ captchaToken: undefined })).status, 403);
  assert.equal(stored().length, 0);
});

test('honeypot filled -> 403 before any lookup', async () => {
  assert.equal((await send({ website: 'x' })).status, 403);
  assert.equal(rpcCalls.length, 0);
});

test('email: sent after storing, without personal details; a failure does not matter', async () => {
  await send();
  await new Promise((r) => setTimeout(r, 20));
  const mail = http.find((c) => c.url.includes('resend'));
  assert.deepEqual(mail.body.to, ['visitor@example.com']);
  assert.match(mail.body.text, /77/);
  for (const v of PERSONAL) assert.ok(!mail.body.text.includes(v));

  mailAnswer = async () => { throw new Error('down'); };
  assert.equal((await send()).status, 201);
  mailAnswer = async () => ({ ok: false, status: 422 });
  assert.equal((await send()).status, 201);
  await new Promise((r) => setTimeout(r, 20));
  assertNoPersonalData();
});

test('open dashboards are told about a web complaint', async () => {
  const seen = [];
  const stop = onComplaintCreated((row) => seen.push(row.id));
  await send();
  await new Promise((r) => setTimeout(r, 20));
  stop();
  assert.deepEqual(seen, [77]);
});

test('bad shape: unknown field, wrong type, broken JSON -> 400', async () => {
  assert.equal((await send({ extra: 1 })).status, 400);
  assert.equal((await send({ tz: 123456782 })).status, 400);
  assert.equal((await request(app).post('/api/public/complaints').type('json').send('{')).status, 400);
  assertNoPersonalData();
});

test('trips: one per direction with its destination', async () => {
  trips = [trip(0, '14:05', 'ירושלים'), trip(1, '14:06', 'תל אביב')];
  const q = { date: YESTERDAY, stop: '638', line: '480', time: '14:05' };
  const res = await request(app).get('/api/public/trips').query(q);
  assert.deepEqual(res.body.data, {
    trips: [
      { directionId: 0, destination: 'ירושלים', plannedDepartureAt: `${YESTERDAY}T14:05:00` },
      { directionId: 1, destination: 'תל אביב', plannedDepartureAt: `${YESTERDAY}T14:06:00` },
    ],
    substitutedFrom: null,
  });
  const none = await request(app).get('/api/public/trips').query({ ...q, time: '03:00' });
  assert.equal(none.status, 422);
  assert.deepEqual(none.body.errors, [{ field: 'time', code: 'NO_TRIP' }]);
});

test('stops: search by name (word starts first, no repeats), by number, special characters', async () => {
  const names = (await request(app).get('/api/public/stops').query({ q: 'חמד' })).body.data;
  assert.deepEqual(names.map((s) => s.code), [7, 638, 1]);
  assert.deepEqual((await request(app).get('/api/public/stops').query({ q: '638' })).body.data, [{ code: 638, name: 'מחלף חמד' }]);
  await request(app).get('/api/public/stops').query({ q: 'א%_*ב' });
  assert.deepEqual(rpcCalls.at(-1), ['ilike', '%א\\%\\_ב%']);
  assert.equal((await request(app).get('/api/public/stops').query({ q: 'א' })).status, 400);
});

test('lines at a stop: each once, numeric order; unknown stop -> 404', async () => {
  const res = await request(app).get('/api/public/stops/638/lines');
  assert.deepEqual(res.body.data, { code: 638, name: 'מחלף חמד', lines: ['59', '480', '480א'] });
  const none = await request(app).get('/api/public/stops/999/lines');
  assert.equal(none.status, 404);
  assert.equal(none.body.code, 'STOP_NOT_FOUND');
});

test('form settings: reasons and public settings only', async () => {
  const res = await request(app).get('/api/public/form');
  assert.deepEqual(res.body.data, {
    reasons: [{ code: 1, description: 'אי יציאה' }, { code: 2, description: 'יציאה מאוחרת' }],
    captchaSiteKey: 'site-key', emailReceipt: true, ivrPhone: null,
  });
  assert.ok(!JSON.stringify(res.body).includes('captcha-secret'));
});

test('form page policy: Turnstile allowed there, and nowhere else', async () => {
  const { formPageHeaders } = await import('../src/routes/pages.routes.js');
  let csp;
  formPageHeaders({}, { setHeader: (k, v) => (csp = v) }, () => {});
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/);
  const res = await request(app).get('/health');
  assert.ok(!res.headers['content-security-policy'].includes('cloudflare'));
});
