import { test, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

// Must be set before env.js is imported. dotenv never overrides existing vars.
Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'test-key',
});

// 2026-11-20 (Friday) 15:00 in Israel
const NOW = new Date('2026-11-20T13:00:00Z');
const STATION = { code: 638, name: 'מחלף חמד' };
const ASK = { date: '2026-11-20', station: STATION, line: '480', time: '14:05' };

let checks;
let supabase;
let tables; // { [table]: rows | { error } }
let coveredDates;
let schedule; // trips returned by the RPC, by p_from date
let rpcCalls;

before(async () => {
  checks = await import('../src/services/complaintChecks.service.js');
  ({ supabase } = await import('../src/config/supabase.js'));
});

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  tables = {};
  coveredDates = [];
  schedule = {};
  rpcCalls = [];
  mock.method(supabase, 'from', (table) => {
    let dates;
    const result = (single) => {
      if (tables[table]?.error) return { data: null, error: tables[table].error };
      const rows =
        table === 'hist_days'
          ? coveredDates.filter((d) => dates.includes(d)).map((service_date) => ({ service_date }))
          : (tables[table] ?? []);
      return { data: single ? (rows[0] ?? null) : rows, error: null };
    };
    const builder = {
      select: () => builder,
      eq: (_, value) => ((dates = [value]), builder),
      in: (_, values) => ((dates = values), builder),
      or: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => result(true),
      then: (resolve, reject) => Promise.resolve(result(false)).then(resolve, reject),
    };
    return builder;
  });
  mock.method(supabase, 'rpc', async (name, params) => {
    rpcCalls.push({ name, ...params });
    return { data: schedule[params.p_from.slice(0, 10)] ?? [], error: null };
  });
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

const trip = (direction_id, at, extra = {}) => ({
  trip_key: 10 + direction_id,
  service_date: at.slice(0, 10),
  origin_departure_at: at,
  direction_id,
  agency_name: 'אגד',
  route_desc: '10480-1-0',
  ...extra,
});

test('checkStop: known stop', async () => {
  tables.gtfs_stops = [{ stop_name: 'מחלף חמד' }];
  assert.deepEqual(await checks.checkStop('638'), { ok: true, station: STATION });
});

test('checkStop: bad number is not looked up; unknown stop', async () => {
  for (const raw of ['0', '123456', '12a', '', undefined]) {
    assert.deepEqual(await checks.checkStop(raw), { ok: false, code: 'STOP_INVALID' }, String(raw));
  }
  assert.equal(supabase.from.mock.callCount(), 0);
  assert.deepEqual(await checks.checkStop('638'), { ok: false, code: 'STOP_NOT_FOUND', stopCode: 638 });
});

test('checkStop: a database error is thrown, not reported as an unknown stop', async () => {
  tables.gtfs_stops = { error: { message: 'connection lost' } };
  await assert.rejects(checks.checkStop('638'), { statusCode: 500 });
});

test('checkLineAtStop: ends of the line, null when the directions differ', async () => {
  const there = { route_id: 1, route_long_name: 'תל אביב<->ירושלים-1#' };
  const back = { route_id: 2, route_long_name: 'ירושלים<->תל אביב-2#' };
  tables.gtfs_routes = [there];
  assert.deepEqual(await checks.checkLineAtStop('480', STATION), {
    ok: true,
    lineEnds: { from: 'תל אביב', to: 'ירושלים' },
  });
  tables.gtfs_routes = [there, back];
  assert.deepEqual(await checks.checkLineAtStop('480', STATION), { ok: true, lineEnds: null });
  tables.gtfs_routes = [];
  assert.deepEqual(await checks.checkLineAtStop('480', STATION), { ok: false, code: 'LINE_NOT_AT_STOP' });
});

test('findTripCandidates: one trip, search window of 2 minutes each way', async () => {
  schedule['2026-11-20'] = [trip(0, '2026-11-20T14:06:00')];
  const result = await checks.findTripCandidates(ASK);
  assert.equal(result.ok, true);
  assert.equal(result.scheduleDate, null);
  assert.deepEqual(result.candidates.map((t) => t.trip_key), [10]);
  assert.deepEqual(rpcCalls, [
    {
      name: 'gtfs_trips_by_origin_departure',
      p_stop_code: 638,
      p_line: '480',
      p_from: '2026-11-20T14:03:00',
      p_to: '2026-11-20T14:07:00',
    },
  ]);
});

test('findTripCandidates: several directions, the closest trip of each, closest first', async () => {
  schedule['2026-11-20'] = [
    trip(0, '2026-11-20T14:03:00', { trip_key: 1 }),
    trip(0, '2026-11-20T14:06:00', { trip_key: 2 }),
    trip(1, '2026-11-20T14:05:00', { trip_key: 3 }),
  ];
  const result = await checks.findTripCandidates(ASK);
  assert.equal(result.tripsFound, 3);
  assert.deepEqual(result.candidates.map((t) => t.trip_key), [3, 2]);
});

test('findTripCandidates: a time in the future is not searched', async () => {
  assert.deepEqual(await checks.findTripCandidates({ ...ASK, time: '15:01' }), {
    ok: false,
    code: 'TIME_IN_FUTURE',
    at: '2026-11-20T15:01:00',
  });
  assert.equal(rpcCalls.length, 0);
});

test('findTripCandidates: schedule stored, no such trip', async () => {
  coveredDates = ['2026-11-20'];
  const result = await checks.findTripCandidates(ASK);
  assert.deepEqual(result, { ok: false, code: 'NO_TRIP', at: '2026-11-20T14:05:00', scheduleDate: null });
  assert.equal(rpcCalls.length, 1);
});

test('findTripCandidates: missing date uses the same weekday, times moved back', async () => {
  coveredDates = ['2026-11-13'];
  schedule['2026-11-13'] = [trip(0, '2026-11-13T14:05:00')];
  const result = await checks.findTripCandidates(ASK);
  assert.equal(result.scheduleDate, '2026-11-13');
  const [found] = result.candidates;
  assert.equal(found.origin_departure_at, '2026-11-20T14:05:00');
  assert.equal(found.service_date, '2026-11-13');
  assert.equal(found.schedule_shift_days, 7);
});

test('findTripCandidates: no trip in the substitute schedule either', async () => {
  coveredDates = ['2026-11-13'];
  const result = await checks.findTripCandidates(ASK);
  assert.equal(result.code, 'NO_TRIP');
  assert.equal(result.scheduleDate, '2026-11-13');
});

test('findTripCandidates: no schedule and no substitute', async () => {
  assert.deepEqual(await checks.findTripCandidates(ASK), {
    ok: false,
    code: 'SCHEDULE_UNAVAILABLE',
    at: '2026-11-20T14:05:00',
  });
});

test('checkArrival: valid, after midnight, bad format, future', () => {
  const today = trip(0, '2026-11-20T14:05:00');
  assert.deepEqual(checks.checkArrival(today, '1420'), {
    ok: true,
    arrival: { time: '14:20', at: '2026-11-20T14:20:00' },
  });
  assert.equal(
    checks.checkArrival(trip(0, '2026-11-19T23:50:00'), '00:20').arrival.at,
    '2026-11-20T00:20:00'
  );
  assert.deepEqual(checks.checkArrival(today, '2570'), {
    ok: false,
    code: 'ARRIVAL_INVALID',
    reason: 'bad_time',
  });
  assert.deepEqual(checks.checkArrival(today, '15:01'), {
    ok: false,
    code: 'ARRIVAL_IN_FUTURE',
    at: '2026-11-20T15:01:00',
  });
});

const HIST_ROWS = [
  { stop_sequence: 1, stop_code: 100, stop_name: 'מוצא', departure_sec: 50700, pickup_type: 0, is_last_stop: false },
  { stop_sequence: 2, stop_code: 638, stop_name: 'מחלף חמד', departure_sec: 51600, pickup_type: 0, is_last_stop: false },
  { stop_sequence: 3, stop_code: 200, stop_name: 'יעד', departure_sec: 52200, pickup_type: 1, is_last_stop: true },
];

test('readTripStops: planned time of a substitute date is moved to the incident date', async () => {
  tables.hist_stop_trips = HIST_ROWS;
  const same = await checks.readTripStops(trip(0, '2026-11-20T14:05:00'), 638);
  assert.equal(same.plannedAtStop, '2026-11-20T14:20:00');
  const moved = await checks.readTripStops(
    trip(0, '2026-11-20T14:05:00', { service_date: '2026-11-13', schedule_shift_days: 7 }),
    638
  );
  assert.equal(moved.plannedAtStop, '2026-11-20T14:20:00');
  assert.deepEqual(moved.origin, { code: 100, name: 'מוצא' });
  assert.deepEqual(moved.destination, { code: 200, name: 'יעד' });
});

test('buildComplaintRecord: arrival times only for a late departure', () => {
  const values = {
    tz: '123456782',
    date: '2026-11-20',
    station: STATION,
    line: '480',
    trip: trip(0, '2026-11-20T14:05:00'),
    arrivalAt: '2026-11-20T14:50:00',
    stops: {
      origin: { code: 100, name: 'מוצא' },
      destination: { code: 200, name: 'יעד' },
      plannedAtStop: '2026-11-20T14:20:00',
    },
  };
  const late = checks.buildComplaintRecord({ ...values, reasonId: 2 });
  assert.deepEqual(late, {
    tz: '123456782',
    incidentDate: '2026-11-20',
    lineNumber: '480',
    waitingStop: STATION,
    originStop: { code: 100, name: 'מוצא' },
    destinationStop: { code: 200, name: 'יעד' },
    reasonId: 2,
    agencyName: 'אגד',
    plannedDepartureAt: '2026-11-20T14:05:00',
    routeDesc: '10480-1-0',
    histTripKey: 10,
    plannedArrivalAt: '2026-11-20T14:20:00',
    actualArrivalAt: '2026-11-20T14:50:00',
  });
  const other = checks.buildComplaintRecord({ ...values, reasonId: 1 });
  assert.equal(other.plannedArrivalAt, null);
  assert.equal(other.actualArrivalAt, null);
});
