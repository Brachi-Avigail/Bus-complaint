import { test, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { todayInIsrael, formatHebrewDate } from '../src/services/dateValidator.js';

// Must be set before the app (and env.js) is imported. dotenv never overrides existing vars.
const SECRET = 'test-secret-1234567890';
Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'test-key',
  IVR_SECRET: SECRET,
  IVR_ALLOWED_IPS: '',
  IVR_MAX_ATTEMPTS: '0', // no limit
  IVR_RATE_LIMIT: '10000', // this file sends far more than the production limit per minute
  LOG_FULL_ID: 'false',
  TRUST_PROXY: '',
});

let app;
let logs;
let supabase;
let clearReasonsCache;
let REASONS_CACHE_TTL_MS;

before(async () => {
  ({ default: app } = await import('../src/app.js'));
  ({ supabase } = await import('../src/config/supabase.js'));
  ({ clearReasonsCache, REASONS_CACHE_TTL_MS } = await import('../src/services/reasons.service.js'));
});

// Fake Supabase for the two lookups used by the IVR:
//   gtfs_stops:  .select().eq('stop_code', code).limit(1).maybeSingle()
//   gtfs_routes: .select().eq('route_short_name', line).eq('...stop_code', code).limit(1)  (awaited)
//   hist_days:   .select().eq('service_date', date).maybeSingle()  (dates in coveredDates)
//   complaint_reasons: .select().eq('is_active', true).order('reason_id')  (rows in reasonRows)
// stops: { [code]: name }. lines: { [line]: [stop codes it serves] }. dbError: simulate a failure.
// Route names come from ROUTE_NAMES. reasonsError: a failure of the reasons query only.
//   hist_stop_trips: .select().eq('trip_key').eq('service_date').or(...).order('stop_sequence')
//     (stops of the trips given to mockSchedule; see tripStopRows)
let lookedUpCodes;
let lineQueries;
let reasonQueries;
let coveredDates = [];
let reasonRows = [];
let reasonsError = null;
// hist_stop_trips: queries made, errors to return (one per query, then success),
// and an optional promise that holds the answer back (to check the caller does not wait)
let histQueries;
let histErrors;
let histGate;
let histAnswered;
const mockStops = (stops, dbError = null, lines = {}) => {
  mock.method(supabase, 'from', (table) => {
    const filters = {};
    let orderBy = null;
    let orFilter = null;
    const result = () => {
      if (dbError) return { data: null, error: dbError };
      if (table === 'hist_stop_trips') {
        histQueries.push({ filters: { ...filters }, or: orFilter, orderBy });
        const answer = () => {
          histAnswered = true;
          const error = histErrors.shift();
          if (error) return { data: null, error };
          return { data: histRows(filters, orFilter), error: null };
        };
        return histGate ? histGate.then(answer) : answer();
      }
      if (table === 'complaint_reasons') {
        reasonQueries.push({ filters: { ...filters }, orderBy });
        if (reasonsError) return { data: null, error: reasonsError };
        const rows = reasonRows
          .filter((r) => !('is_active' in filters) || r.is_active === filters.is_active)
          .map(({ reason_id, description }) => ({ reason_id, description }));
        if (orderBy) rows.sort((a, b) => a[orderBy] - b[orderBy]);
        return { data: rows, error: null };
      }
      if (table === 'gtfs_routes') {
        const code = filters['gtfs_patterns.gtfs_pattern_stops.gtfs_stops.stop_code'];
        const served = lines[filters.route_short_name]?.includes(code);
        const route = { route_id: 1, route_long_name: ROUTE_NAMES[filters.route_short_name] ?? null };
        return { data: served ? [route] : [], error: null };
      }
      if (table === 'hist_days') {
        // .in('service_date', [...]) (same-weekday substitute): every covered date of the list
        if (Array.isArray(filters.service_date)) {
          const rows = filters.service_date.filter((d) => coveredDates.includes(d));
          return { data: rows.map((service_date) => ({ service_date })), error: null };
        }
        const covered = coveredDates.includes(filters.service_date);
        return { data: covered ? { service_date: filters.service_date } : null, error: null };
      }
      const name = stops[filters.stop_code];
      return { data: name ? { stop_name: name } : null, error: null };
    };
    const builder = {
      select: () => builder,
      eq: (col, val) => {
        filters[col] = val;
        if (table === 'gtfs_stops') lookedUpCodes.push(val);
        return builder;
      },
      in: (col, vals) => {
        filters[col] = vals;
        return builder;
      },
      limit: () => {
        if (table === 'gtfs_routes') lineQueries.push({ ...filters });
        return builder;
      },
      order: (col) => {
        orderBy = col;
        return builder;
      },
      or: (expr) => {
        orFilter = expr;
        return builder;
      },
      maybeSingle: async () => result(),
      then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
    };
    return builder;
  });
};

// Fake planned schedule for supabase.rpc('gtfs_trips_by_origin_departure', ...).
// Emulates the SQL: same line, the trip stops at p_stop_code, and
// service_date + origin_sec (may be >= 24h, i.e. after midnight) is within [p_from, p_to].
// trips: [{ trip_key, line, stops: [codes], service_date, origin_sec, direction_id, route_long_name }]
let rpcCalls;
const localMs = (s) => Date.parse(`${s.slice(0, 19)}Z`);

// Stops of a trip in the history. Default pattern: origin 100, the trip's stops
// (10 minutes apart), destination 200 (no pickup). A trip may set its own `pattern`:
// [{ code, name?, offset (sec after origin), pickup? }]
let scheduleTrips = [];
const ORIGIN_STOP = { code: 100, name: 'תחנת מוצא' };
const DESTINATION_STOP = { code: 200, name: 'תחנת יעד' };
const STEP_SEC = 600;
const tripStopRows = (t) => {
  const pattern = t.pattern ?? [
    { ...ORIGIN_STOP, offset: 0 },
    ...t.stops.map((code, i) => ({ code, offset: (i + 1) * STEP_SEC })),
    { ...DESTINATION_STOP, offset: (t.stops.length + 1) * STEP_SEC, pickup: 1 },
  ];
  return pattern.map((s, i) => ({
    trip_key: t.trip_key,
    service_date: t.service_date,
    stop_sequence: i + 1,
    stop_code: s.code,
    stop_name: s.name ?? STOPS[s.code] ?? `תחנה ${s.code}`,
    departure_sec: t.origin_sec + s.offset,
    pickup_type: s.pickup ?? 0,
    is_last_stop: i === pattern.length - 1,
  }));
};
// Emulates .or('stop_sequence.eq.1,is_last_stop.is.true,stop_code.eq.<code>')
const histRows = (filters, orFilter) => {
  const code = Number(/stop_code\.eq\.(\d+)/.exec(orFilter ?? '')?.[1]);
  return scheduleTrips
    .filter((t) => t.trip_key === filters.trip_key && t.service_date === filters.service_date)
    .flatMap(tripStopRows)
    .filter((r) => r.stop_sequence === 1 || r.is_last_stop || r.stop_code === code)
    .sort((a, b) => a.stop_sequence - b.stop_sequence)
    .map(({ trip_key, service_date, ...row }) => row);
};

// Fake ivr_submit_complaint (db/complaints.sql) on in-memory users / complaints.
// submitError: the RPC fails (nothing stored).
let fakeDb;
let submitCalls;
let submitError;
const fakeSubmit = (params) => {
  submitCalls.push(params);
  if (submitError) return { data: null, error: submitError };
  const stored = fakeDb.complaints.find((c) => c.call_id === params.p_call_id);
  if (stored) return { data: [{ complaint_id: stored.complaint_id, created: false, user_created: false }], error: null };

  let user = fakeDb.users.find((u) => u.tz === params.p_tz);
  const userCreated = !user;
  if (!user) {
    user = { id: fakeDb.users.length + 1, tz: params.p_tz, phone: params.p_phone, first_name: 'ישראל', last_name: 'ישראלי' };
    fakeDb.users.push(user);
  }
  const { p_tz, p_phone, ...fields } = params;
  const complaint = {
    complaint_id: fakeDb.complaints.length + 1,
    user_id: user.id,
    ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.slice(2), v])),
    status: 'new', // column defaults
    updated_at: null,
  };
  fakeDb.complaints.push(complaint);
  return { data: [{ complaint_id: complaint.complaint_id, created: true, user_created: userCreated }], error: null };
};

const mockSchedule = (trips, covered) => {
  coveredDates = covered;
  scheduleTrips = trips;
  mock.method(supabase, 'rpc', async (fn, params) => {
    if (fn === 'ivr_submit_complaint') return fakeSubmit(params);
    rpcCalls.push({ fn, ...params });
    const data = trips
      .map((t) => ({
        ...t,
        origin_departure_at: new Date(localMs(`${t.service_date}T00:00:00`) + t.origin_sec * 1000)
          .toISOString()
          .slice(0, 19),
      }))
      .filter(
        (t) =>
          t.line === params.p_line &&
          t.stops.includes(params.p_stop_code) &&
          localMs(t.origin_departure_at) >= localMs(params.p_from) &&
          localMs(t.origin_departure_at) <= localMs(params.p_to)
      )
      .map(({ trip_key, service_date, origin_departure_at, origin_sec, direction_id, route_long_name }) => ({
        trip_key,
        service_date,
        origin_departure_at,
        origin_departure_sec: origin_sec,
        direction_id,
        trip_headsign: null,
        agency_name: 'אגד',
        route_desc: null,
        route_long_name,
      }));
    return { data, error: null };
  });
};

beforeEach(() => {
  logs = [];
  lookedUpCodes = [];
  lineQueries = [];
  rpcCalls = [];
  coveredDates = [];
  reasonQueries = [];
  reasonRows = REASONS;
  reasonsError = null;
  clearReasonsCache();
  histQueries = [];
  histErrors = [];
  histGate = null;
  histAnswered = false;
  fakeDb = { users: [], complaints: [] };
  submitCalls = [];
  submitError = null;
  extraParams = {};
  mock.restoreAll();
  mock.method(console, 'log', (msg) => logs.push(String(msg)));
  mock.method(console, 'warn', () => {});
  mock.method(console, 'error', () => {});
});

// Sent with every request of a test (e.g. ApiTime)
let extraParams = {};
const call = (params) =>
  request(app)
    .get('/api/ivr')
    .query({ token: SECRET, ApiPhone: '0501234567', ...extraParams, ...params });

const ID_OPTIONS = '=ID,no,,5,10,No,yes,no';
const WELCOME_READ =
  'read=t-שלום וברוכים הבאים למערכת תלונות אוטובוסים.t-נא הקש מספר תעודת זהות ולסיום הקש סולמית' +
  ID_OPTIONS;
const RETRY_READ =
  'read=t-מספר תעודת הזהות שהוקש אינו תקין.t-נא נסה שוב.t-נא הקש מספר תעודת זהות ולסיום הקש סולמית' +
  ID_OPTIONS;
const REENTER_READ = 'read=t-הקש שוב תעודת זהות ולסיום הקש סולמית' + ID_OPTIONS;
const confirmRead = (keyed) =>
  `read=t-מספר תעודת הזהות שהוקש הינו.d-${keyed}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=CONFIRM,no,1,1,7,No,yes,yes,,1.2`;
const STATION_READ =
  'read=t-אנא הקש את מספר התחנה של התחנה בה המתנת לאוטובוס ולסיום הקש סולמית=STATION,no,,1,10,No,yes,no';
const DETAILS_RECEIVED = 'id_list_message=t-תודה.t-הפרטים התקבלו&go_to_folder=hangup';
const STATION_OPTIONS = '=STATION,no,,1,10,No,yes,no';
const STATION_REENTER_READ = 'read=t-הקש שוב מספר תחנה ולסיום הקש סולמית' + STATION_OPTIONS;
const STATION_INVALID_READ =
  'read=t-מספר התחנה שהוקש אינו תקין.t-נא נסה שוב.t-הקש שוב מספר תחנה ולסיום הקש סולמית' +
  STATION_OPTIONS;
const STATION_NOT_FOUND_READ =
  'read=t-מספר התחנה שהוקש לא נמצא.t-נא נסה שוב.t-הקש שוב מספר תחנה ולסיום הקש סולמית' +
  STATION_OPTIONS;
const stationConfirmRead = (name) =>
  `read=t-התחנה שהוקשה היא.t-${name}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=STATION_CONFIRM,no,1,1,7,No,yes,yes,,1.2`;
const ERROR_HANGUP =
  'id_list_message=t-אירעה שגיאה במערכת.t-נא נסה שוב מאוחר יותר&go_to_folder=hangup';

const STOPS = { 638: 'מחלף חמד', 21: 'ת. מרכזית ירושלים' };

const DATE_OPTIONS = '=DATE,no,,1,10,No,yes,no';
const DATE_READ =
  'read=t-נא הקש את התאריך בו קרתה הבעיה.t-יום וחודש בארבע ספרות ולאחריו הקש סולמית' + DATE_OPTIONS;
const DATE_REENTER =
  't-הקש שוב את התאריך.t-יום וחודש בארבע ספרות ולאחריו הקש סולמית' + DATE_OPTIONS;
const dateConfirmRead = (spoken) =>
  `read=t-התאריך שהוקש הוא.t-${spoken}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=DATE_CONFIRM,no,1,1,7,No,yes,yes,,1.2`;

// Today (Israel time) as keyed on the phone (DDMM), and as played back
const today = todayInIsrael();
const pad2 = (n) => String(n).padStart(2, '0');
const TODAY_DDMM = pad2(today.day) + pad2(today.month);
const TODAY_ISO = `${today.year}-${pad2(today.month)}-${pad2(today.day)}`;
const TODAY_SPOKEN = formatHebrewDate(today);

// Runs a call up to the date prompt (ID 123456782 confirmed). Returns the params sent so far.
const reachDateStep = async (callId) => {
  const params = { ApiCallId: callId, ID: '123456782' };
  await call({ ApiCallId: callId });
  await call(params);
  assert.equal((await call({ ...params, CONFIRM: '1' })).text, DATE_READ);
  return { ...params, CONFIRM: '1' };
};

// Yesterday (Israel time): times on it are always in the past
const yesterdayUtc = new Date(Date.UTC(today.year, today.month - 1, today.day - 1));
const YESTERDAY = {
  year: yesterdayUtc.getUTCFullYear(),
  month: yesterdayUtc.getUTCMonth() + 1,
  day: yesterdayUtc.getUTCDate(),
};
const YESTERDAY_DDMM = pad2(YESTERDAY.day) + pad2(YESTERDAY.month);
const YESTERDAY_ISO = yesterdayUtc.toISOString().slice(0, 10);
const isoDaysBefore = (days) =>
  new Date(yesterdayUtc.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const twoDaysAgoUtc = new Date(yesterdayUtc.getTime() - 24 * 60 * 60 * 1000);
const TWO_DAYS_AGO = {
  year: twoDaysAgoUtc.getUTCFullYear(),
  month: twoDaysAgoUtc.getUTCMonth() + 1,
  day: twoDaysAgoUtc.getUTCDate(),
};
const TWO_DAYS_AGO_DDMM = pad2(TWO_DAYS_AGO.day) + pad2(TWO_DAYS_AGO.month);
const DATES = {
  [TODAY_DDMM]: TODAY_SPOKEN,
  [YESTERDAY_DDMM]: formatHebrewDate(YESTERDAY),
  [TWO_DAYS_AGO_DDMM]: formatHebrewDate(TWO_DAYS_AGO),
};

// Runs a call up to the station prompt (ID and the date confirmed; today by default)
const reachStationStep = async (callId, ddmm = TODAY_DDMM) => {
  const params = { ...(await reachDateStep(callId)), DATE: ddmm };
  assert.equal((await call(params)).text, dateConfirmRead(DATES[ddmm]));
  assert.equal((await call({ ...params, DATE_CONFIRM: '1' })).text, STATION_READ);
  return { ...params, DATE_CONFIRM: '1' };
};

test('date: valid DDMM is played back with 1 / 2', async () => {
  const params = await reachDateStep('d1');
  assert.equal((await call({ ...params, DATE: TODAY_DDMM })).text, dateConfirmRead(TODAY_SPOKEN));
});

test('date: wrong format or impossible date -> "invalid", asks again', async () => {
  const params = await reachDateStep('d2');
  const invalid = 'read=t-התאריך שהוקש אינו תקין.t-נא נסה שוב.' + DATE_REENTER;
  assert.equal((await call({ ...params, DATE: '123' })).text, invalid);
  assert.equal((await call({ ...params, DATE: '3213' })).text, invalid);
});

test('date: more than 30 days back -> "up to 30 days", asks again', async () => {
  const params = await reachDateStep('d3');
  const old = new Date(Date.UTC(today.year, today.month - 1, today.day - 45));
  const oldDdmm = pad2(old.getUTCDate()) + pad2(old.getUTCMonth() + 1);
  const res = await call({ ...params, DATE: oldDdmm });
  assert.equal(
    res.text,
    'read=t-ניתן לדווח על תקלה עד שלושים יום אחורה.t-נא נסה שוב.' + DATE_REENTER
  );
});

test('date: 2 asks again; the new date is confirmed despite the resent DATE_CONFIRM=2', async () => {
  const params = { ...(await reachDateStep('d4')), DATE: TODAY_DDMM };
  await call(params);
  assert.equal((await call({ ...params, DATE_CONFIRM: '2' })).text, 'read=' + DATE_REENTER);

  const next = { ...params, DATE: [TODAY_DDMM, TODAY_DDMM], DATE_CONFIRM: '2' };
  assert.equal((await call(next)).text, dateConfirmRead(TODAY_SPOKEN));
  assert.equal((await call({ ...next, DATE_CONFIRM: '1' })).text, STATION_READ);
});

const LINES = { 960: [638], 109: [638], 470: [21] };
// MOT route_long_name format: 'origin-city<->destination-city-direction#alternative'
const ROUTE_NAMES = { 960: 'מחלף חמד-ירושלים<->ת. מרכזית-תל אביב יפו-1#' };
const LINE_OPTIONS = '=LINE,no,,1,10,No,yes,no';
const LINE_READ = 'read=t-נא הקש את מספר הקו ולאחריו הקש סולמית' + LINE_OPTIONS;
const LINE_REENTER = 't-הקש שוב את מספר הקו ולאחריו הקש סולמית' + LINE_OPTIONS;
const lineConfirmRead = (line) =>
  `read=t-מספר הקו שהוקש הוא.t-${line}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=LINE_CONFIRM,no,1,1,7,No,yes,yes,,1.2`;

// Runs a call up to the line prompt (ID, the date and station 638 confirmed)
const reachLineStep = async (callId, ddmm = TODAY_DDMM) => {
  const params = { ...(await reachStationStep(callId, ddmm)), STATION: '638' };
  await call(params);
  assert.equal((await call({ ...params, STATION_CONFIRM: '1' })).text, LINE_READ);
  return { ...params, STATION_CONFIRM: '1' };
};

const TIME_OPTIONS = '=TIME,no,,1,10,No,no,no';
const TIME_READ =
  'read=t-נא הקש את שעת היציאה המתוכננת של האוטובוס מתחנת המוצא.t-שעות ודקות בארבע ספרות ולאחריו הקש סולמית' +
  TIME_OPTIONS;
const TIME_REENTER = 't-הקש שוב את שעת היציאה.t-שעות ודקות בארבע ספרות ולאחריו הקש סולמית' + TIME_OPTIONS;
const timeConfirmRead = (time, to) =>
  `read=t-שעת היציאה שהוקשה היא.t-${time}.t-לכיוון ${to}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=TIME_CONFIRM,no,1,1,7,No,yes,yes,,1.2`;
// "-" and "." are spoken as spaces
const TO_TA = 'ת מרכזית תל אביב יפו';
const FROM_HEMED = 'מחלף חמד ירושלים';
const noTripRead = (line, time) =>
  `read=t-אין נסיעה לקו ${line} מכיוון ${FROM_HEMED} לכיוון ${TO_TA} בשעה ${time}.t-נא נסה שוב.` +
  TIME_REENTER;

// Runs a call up to the time prompt (date yesterday by default, station 638, line 960 confirmed)
const reachTimeStep = async (callId, ddmm = YESTERDAY_DDMM, line = '960') => {
  mockStops(STOPS, null, LINES);
  const params = { ...(await reachLineStep(callId, ddmm)), LINE: line };
  assert.equal((await call(params)).text, lineConfirmRead(line));
  assert.equal((await call({ ...params, LINE_CONFIRM: '1' })).text, TIME_READ);
  return { ...params, LINE_CONFIRM: '1' };
};

// complaint_reasons rows, deliberately not in code order; code 4 is no longer active
const REASONS = [
  { reason_id: 1, description: 'האוטובוס לא הגיע', is_active: true },
  { reason_id: 3, description: 'הנהג לא עצר בתחנה', is_active: true },
  { reason_id: 2, description: 'יציאה מאוחרת', is_active: true },
  { reason_id: 4, description: 'סיבה ישנה', is_active: false },
];
// "<description> הקש" + the code digit by digit, active reasons only, by code
const REASON_LIST =
  't-האוטובוס לא הגיע הקש.d-1.t-יציאה מאוחרת הקש.d-2.t-הנהג לא עצר בתחנה הקש.d-3';
const REASON_OPTIONS = '=REASON,no,,1,10,No,yes,no';
const REASON_READ = `read=t-נא הקש מספר סיבת התלונה ובסיום הקש סולמית.${REASON_LIST}${REASON_OPTIONS}`;
const REASON_REENTER = `t-הקש שוב מספר סיבת התלונה ובסיום הקש סולמית.${REASON_LIST}${REASON_OPTIONS}`;
const REASON_INVALID = `read=t-מספר הסיבה שהוקש אינו תקין.t-נא נסה שוב.${REASON_REENTER}`;
const reasonConfirmRead = (description) =>
  `read=t-סיבת התלונה שהוקשה היא.t-${description}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=REASON_CONFIRM,no,1,1,7,No,yes,yes,,1.2`;

// Sends the time confirmation (params must include TIME_CONFIRM=1), then reason 1 + confirm
const finishWithReason = async (params) => {
  assert.equal((await call(params)).text, REASON_READ);
  const withReason = { ...params, REASON: '1' };
  assert.equal((await call(withReason)).text, reasonConfirmRead('האוטובוס לא הגיע'));
  assert.equal((await call({ ...withReason, REASON_CONFIRM: '1' })).text, DETAILS_RECEIVED);
};

const H = 3600;
const trip = (fields) => ({
  line: '960',
  stops: [638],
  service_date: YESTERDAY_ISO,
  direction_id: 0,
  route_long_name: ROUTE_NAMES['960'],
  ...fields,
});

const eventLog = (event) => logs.map((l) => JSON.parse(l)).find((l) => l.event === event);

const receivedLogs = () =>
  logs.map((l) => JSON.parse(l)).filter((l) => l.event === 'id_received');

test('first request: welcome + read ID', async () => {
  const res = await call({ ApiCallId: 'c1' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^text\/plain; charset=utf-8/);
  assert.equal(res.text, WELCOME_READ);
});

test('POST form body works too', async () => {
  const res = await request(app)
    .post('/api/ivr')
    .type('form')
    .send({ token: SECRET, ApiCallId: 'c-post', ApiPhone: '0501234567' });
  assert.equal(res.status, 200);
  assert.equal(res.text, WELCOME_READ);
});

test('valid ID: plays it back and asks 1 / 2, nothing logged yet', async () => {
  await call({ ApiCallId: 'c2' });
  const res = await call({ ApiCallId: 'c2', ID: '123456782' });
  assert.equal(res.text, confirmRead('123456782'));
  assert.equal(receivedLogs().length, 0);
});

test('station: looks up the stop name and asks 1 / 2', async () => {
  mockStops(STOPS);
  const params = await reachStationStep('s1');

  // Old ID / CONFIRM=1 are resent with STATION: must not restart the ID confirmation
  const res = await call({ ...params, STATION: '638' });
  assert.equal(res.text, stationConfirmRead('מחלף חמד'));
  assert.deepEqual(lookedUpCodes, [638]);
});

test('station confirmed with 1: asks for the line', async () => {
  mockStops(STOPS);
  const params = { ...(await reachStationStep('s2')), STATION: '638' };
  await call(params);

  const res = await call({ ...params, STATION_CONFIRM: '1' });
  assert.equal(res.text, LINE_READ);
});

test('line at the station: played back, 1 asks for the departure time', async () => {
  mockStops(STOPS, null, LINES);
  const params = { ...(await reachLineStep('l1')), LINE: '960' };

  assert.equal((await call(params)).text, lineConfirmRead('960'));
  assert.deepEqual(lineQueries, [
    { route_short_name: '960', 'gtfs_patterns.gtfs_pattern_stops.gtfs_stops.stop_code': 638 },
  ]);

  assert.equal((await call({ ...params, LINE_CONFIRM: '1' })).text, TIME_READ);
  assert.equal(eventLog('line_confirmed').line, '960');
});

test('time: valid time -> played back with the destination, 1 logs all details + trip', async () => {
  mockSchedule([trip({ trip_key: 7, origin_sec: 14 * H + 5 * 60 })], [YESTERDAY_ISO]);
  const params = { ...(await reachTimeStep('t1')), TIME: '1405' };

  assert.equal((await call(params)).text, timeConfirmRead('14:05', TO_TA));
  // Only the line, the station and a +/- 2 minute window are requested
  assert.deepEqual(rpcCalls, [
    {
      fn: 'gtfs_trips_by_origin_departure',
      p_stop_code: 638,
      p_line: '960',
      p_from: `${YESTERDAY_ISO}T14:03:00`,
      p_to: `${YESTERDAY_ISO}T14:07:00`,
    },
  ]);

  await finishWithReason({ ...params, TIME_CONFIRM: '1' });
  const entry = eventLog('details_received');
  assert.equal(entry.callId, 't1');
  assert.equal(entry.id, '******782');
  assert.equal(entry.date, YESTERDAY_ISO);
  assert.equal(entry.station, 638);
  assert.equal(entry.stopName, 'מחלף חמד');
  assert.equal(entry.line, '960');
  assert.equal(entry.time, '14:05');
  assert.equal(entry.tripKey, 7);
  assert.equal(entry.directionId, 0);
  assert.equal(entry.plannedDeparture, `${YESTERDAY_ISO}T14:05:00`);
});

test('time: other formats are normalized (14*05, 945)', async () => {
  mockSchedule(
    [trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60 }), trip({ trip_key: 2, origin_sec: 9 * H + 45 * 60 })],
    [YESTERDAY_ISO]
  );
  const params = await reachTimeStep('t2');
  assert.equal((await call({ ...params, TIME: '14*05' })).text, timeConfirmRead('14:05', TO_TA));
  assert.equal((await call({ ...params, TIME_CONFIRM: '2' })).text, 'read=' + TIME_REENTER);
  assert.equal(
    (await call({ ...params, TIME: ['14*05', '945'], TIME_CONFIRM: '2' })).text,
    timeConfirmRead('09:45', TO_TA)
  );
});

test('time: within 2 minutes of the planned time is accepted, 3 minutes is not', async () => {
  mockSchedule([trip({ trip_key: 3, origin_sec: 14 * H + 5 * 60 })], [YESTERDAY_ISO]);
  const params = await reachTimeStep('t3');
  assert.equal((await call({ ...params, TIME: '1408' })).text, noTripRead('960', '14:08'));
  assert.equal((await call({ ...params, TIME: '1403' })).text, timeConfirmRead('14:03', TO_TA));
  await finishWithReason({ ...params, TIME_CONFIRM: '1' });
  // The keyed time is stored; the trip found is the planned one
  assert.equal(eventLog('details_received').time, '14:03');
  assert.equal(eventLog('details_received').tripKey, 3);
});

test('time: no trip at that time -> "no trip for line X from Y to Z at K", asks again', async () => {
  mockSchedule([trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60 })], [YESTERDAY_ISO]);
  const params = await reachTimeStep('t4');
  assert.equal((await call({ ...params, TIME: '1000' })).text, noTripRead('960', '10:00'));
  assert.equal(eventLog('no_trip_at_time').at, `${YESTERDAY_ISO}T10:00:00`);
});

test('time: trip of the other direction (not via this station) does not count', async () => {
  // At 14:05 only direction 1 leaves, and it stops on the other side of the road (stop 639)
  mockSchedule(
    [
      trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60, direction_id: 1, stops: [639] }),
      trip({ trip_key: 2, origin_sec: 15 * H, direction_id: 0 }),
    ],
    [YESTERDAY_ISO]
  );
  const params = await reachTimeStep('t5');
  assert.equal((await call({ ...params, TIME: '1405' })).text, noTripRead('960', '14:05'));
});

test('time: a trip of the line that skips the station does not count', async () => {
  // Same line and direction at 14:05, but an alternative that does not stop at 638
  mockSchedule([trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60, stops: [100, 200] })], [YESTERDAY_ISO]);
  const params = await reachTimeStep('t6');
  assert.equal((await call({ ...params, TIME: '1405' })).text, noTripRead('960', '14:05'));
  assert.equal(rpcCalls[0].p_stop_code, 638);
});

test('time: both directions left at that time -> caller picks the direction', async () => {
  mockSchedule(
    [
      trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60 }),
      trip({
        trip_key: 2,
        origin_sec: 14 * H + 6 * 60,
        direction_id: 1,
        route_long_name: 'ת. מרכזית-תל אביב יפו<->מחלף חמד-ירושלים-2#',
      }),
    ],
    [YESTERDAY_ISO]
  );
  const params = { ...(await reachTimeStep('t7')), TIME: '1405' };
  assert.equal(
    (await call(params)).text,
    `read=t-לנסיעה לכיוון ${TO_TA} הקש אחת.t-לנסיעה לכיוון ${FROM_HEMED} הקש שתיים=DIRECTION,no,1,1,7,No,yes,yes,,1.2`
  );
  assert.equal((await call({ ...params, DIRECTION: '2' })).text, timeConfirmRead('14:05', FROM_HEMED));
  await finishWithReason({ ...params, DIRECTION: '2', TIME_CONFIRM: '1' });
  assert.equal(eventLog('details_received').tripKey, 2);
  assert.equal(eventLog('details_received').directionId, 1);
});

test('time: future time today is rejected without a schedule lookup', async () => {
  mockSchedule([trip({ trip_key: 1, origin_sec: 23 * H + 59 * 60, service_date: TODAY_ISO })], [TODAY_ISO]);
  const params = await reachTimeStep('t8', TODAY_DDMM);
  // Assumes the test does not run at 23:59 Israel time
  assert.equal(
    (await call({ ...params, TIME: '2359' })).text,
    'read=t-השעה שהוקשה עדיין לא הגיעה.t-נא נסה שוב.' + TIME_REENTER
  );
  assert.deepEqual(rpcCalls, []);
});

test('time: after midnight (GTFS 24:30 of the previous service day) matches 00:30', async () => {
  // Service day before yesterday, origin 24:30:00 -> leaves yesterday at 00:30
  mockSchedule([trip({ trip_key: 9, origin_sec: 24 * H + 30 * 60, service_date: isoDaysBefore(1) })], [YESTERDAY_ISO]);
  const params = { ...(await reachTimeStep('t9')), TIME: '0030' };
  assert.equal((await call(params)).text, timeConfirmRead('00:30', TO_TA));
  await finishWithReason({ ...params, TIME_CONFIRM: '1' });
  assert.equal(eventLog('details_received').tripKey, 9);
  assert.equal(eventLog('details_received').plannedDeparture, `${YESTERDAY_ISO}T00:30:00`);
});

test('time: 24:30 of the incident date itself is the next day, not 00:30', async () => {
  mockSchedule([trip({ trip_key: 9, origin_sec: 24 * H + 30 * 60 })], [YESTERDAY_ISO]);
  const params = await reachTimeStep('t10');
  assert.equal((await call({ ...params, TIME: '0030' })).text, noTripRead('960', '00:30'));
});

test('time: no service on the incident date -> "no trip", asks again', async () => {
  // The line runs only on another day; the incident date is in the history but has no service
  mockSchedule([trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60, service_date: isoDaysBefore(2) })], [YESTERDAY_ISO]);
  const params = await reachTimeStep('t11');
  assert.equal((await call({ ...params, TIME: '1405' })).text, noTripRead('960', '14:05'));
});

test('time: date missing and no same-weekday substitute -> apology + hangup, nothing stored', async () => {
  mockSchedule([], []);
  const params = await reachTimeStep('t12');
  assert.equal(
    (await call({ ...params, TIME: '1405' })).text,
    'id_list_message=t-מצטערים.t-אין מידע כרגע על התאריך שהוזן&go_to_folder=hangup'
  );
  assert.equal(eventLog('schedule_not_covered').line, '960');
  assert.equal(submitCalls.length, 0);
});

test('time: date missing from the history -> schedule of the same weekday a week earlier', async () => {
  // Incident date (yesterday) is not stored; the same weekday a week earlier is
  const weekBefore = isoDaysBefore(7);
  mockSchedule([trip({ trip_key: 7, origin_sec: 14 * H + 5 * 60, service_date: weekBefore })], [weekBefore]);
  const params = { ...(await reachTimeStep('t16')), TIME: '1405' };

  assert.equal((await call(params)).text, timeConfirmRead('14:05', TO_TA));
  // First the incident date, then the same window a week earlier
  assert.deepEqual(
    rpcCalls.map((c) => [c.p_from, c.p_to]),
    [
      [`${YESTERDAY_ISO}T14:03:00`, `${YESTERDAY_ISO}T14:07:00`],
      [`${weekBefore}T14:03:00`, `${weekBefore}T14:07:00`],
    ]
  );
  assert.equal(eventLog('schedule_substituted').scheduleDate, weekBefore);

  await finishWithReason({ ...params, TIME_CONFIRM: '1' });
  const entry = eventLog('details_received');
  assert.equal(entry.tripKey, 7);
  assert.equal(entry.scheduleDate, weekBefore);
  // Planned times are moved back to the incident date
  assert.equal(entry.plannedDeparture, `${YESTERDAY_ISO}T14:05:00`);
  assert.equal(submitCalls[0].p_planned_departure_at, `${YESTERDAY_ISO}T14:05:00`);
  assert.equal(submitCalls[0].p_incident_date, YESTERDAY_ISO);
  // The trip's stops are read on the substitute date
  assert.equal(histQueries[0].filters.service_date, weekBefore);
});

test('time: substitute date found but no trip at that time -> "no trip", asks again', async () => {
  const weekBefore = isoDaysBefore(7);
  mockSchedule([trip({ trip_key: 7, origin_sec: 9 * H, service_date: weekBefore })], [weekBefore]);
  const params = await reachTimeStep('t17');
  assert.equal((await call({ ...params, TIME: '1405' })).text, noTripRead('960', '14:05'));
  assert.equal(eventLog('no_trip_at_time').scheduleDate, weekBefore);
});

test('time: nearest same-weekday date wins (one week before over two weeks before)', async () => {
  const oneWeek = isoDaysBefore(7);
  const twoWeeks = isoDaysBefore(14);
  mockSchedule(
    [
      trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60, service_date: twoWeeks }),
      trip({ trip_key: 2, origin_sec: 14 * H + 5 * 60, service_date: oneWeek }),
    ],
    [twoWeeks, oneWeek, isoDaysBefore(3)] // a covered date on another weekday is ignored
  );
  const params = { ...(await reachTimeStep('t18')), TIME: '1405' };
  await call(params);
  assert.equal(eventLog('schedule_substituted').scheduleDate, oneWeek);
  await finishWithReason({ ...params, TIME_CONFIRM: '1' });
  assert.equal(eventLog('details_received').tripKey, 2);
});

test('time: invalid format -> "invalid", asks again without a schedule lookup', async () => {
  mockSchedule([], [YESTERDAY_ISO]);
  const params = await reachTimeStep('t13');
  const invalid = 'read=t-השעה שהוקשה אינה תקינה.t-נא נסה שוב.' + TIME_REENTER;
  for (const time of ['12', '2460', '2400', '14050', '*1405']) {
    assert.equal((await call({ ...params, TIME: time })).text, invalid, time);
  }
  assert.deepEqual(rpcCalls, []);
});

test('time: schedule database error -> error message + hangup', async () => {
  const params = await reachTimeStep('t14');
  mock.method(supabase, 'rpc', async () => ({ data: null, error: { message: 'connection lost' } }));
  assert.equal((await call({ ...params, TIME: '1405' })).text, ERROR_HANGUP);
});

test('time confirm: unexpected key asks to confirm again', async () => {
  mockSchedule([trip({ trip_key: 1, origin_sec: 14 * H + 5 * 60 })], [YESTERDAY_ISO]);
  const params = { ...(await reachTimeStep('t15')), TIME: '1405' };
  await call(params);
  assert.equal((await call({ ...params, TIME_CONFIRM: '5' })).text, timeConfirmRead('14:05', TO_TA));
});

// Runs a call up to the reason prompt (time 14:05 of line 960 confirmed)
// Defaults: yesterday, a trip leaving its origin at 14:05. Options pick another date / trip.
const reachReasonStep = async (
  callId,
  { ddmm = YESTERDAY_DDMM, trips = [trip({ trip_key: 7, origin_sec: 14 * H + 5 * 60 })], covered = [YESTERDAY_ISO], time = '1405' } = {}
) => {
  mockSchedule(trips, covered);
  const params = { ...(await reachTimeStep(callId, ddmm)), TIME: time };
  await call(params);
  assert.equal((await call({ ...params, TIME_CONFIRM: '1' })).text, REASON_READ);
  return { ...params, TIME_CONFIRM: '1' };
};

test('reason: reads every active reason by code, only is_active = true, ordered by reason_id', async () => {
  await reachReasonStep('r1');
  assert.deepEqual(reasonQueries, [{ filters: { is_active: true }, orderBy: 'reason_id' }]);
  assert.ok(!REASON_READ.includes('סיבה ישנה'));
});

test('reason: valid code -> description played back, 1 logs all details + reason, hangup', async () => {
  const params = { ...(await reachReasonStep('r2')), REASON: '3' };
  assert.equal((await call(params)).text, reasonConfirmRead('הנהג לא עצר בתחנה'));
  assert.equal((await call({ ...params, REASON_CONFIRM: '1' })).text, DETAILS_RECEIVED);

  const entry = eventLog('details_received');
  assert.equal(entry.callId, 'r2');
  assert.equal(entry.line, '960');
  assert.equal(entry.time, '14:05');
  assert.equal(entry.tripKey, 7);
  assert.equal(entry.reason, 3);
  assert.equal(entry.reasonDescription, 'הנהג לא עצר בתחנה');
  assert.equal(entry.actualArrival, undefined);
});

test('reason: code not in the table or inactive -> "invalid", list read again', async () => {
  const params = await reachReasonStep('r3');
  assert.equal((await call({ ...params, REASON: '9' })).text, REASON_INVALID);
  assert.equal((await call({ ...params, REASON: '4' })).text, REASON_INVALID); // is_active = false
});

test('reason: invalid input -> "invalid", list read again', async () => {
  const params = await reachReasonStep('r4');
  for (const reason of ['0', '12345', '1*']) {
    assert.equal((await call({ ...params, REASON: reason })).text, REASON_INVALID, reason);
  }
});

test('reason: leading zero is accepted ("01" -> 1)', async () => {
  const params = await reachReasonStep('r5');
  assert.equal((await call({ ...params, REASON: '01' })).text, reasonConfirmRead('האוטובוס לא הגיע'));
});

test('reason change with 2: list read again, new reason confirmed despite the resent REASON_CONFIRM=2', async () => {
  const params = { ...(await reachReasonStep('r6')), REASON: '1' };
  await call(params);
  assert.equal((await call({ ...params, REASON_CONFIRM: '2' })).text, 'read=' + REASON_REENTER);

  const next = { ...params, REASON: ['1', '3'], REASON_CONFIRM: '2' };
  assert.equal((await call(next)).text, reasonConfirmRead('הנהג לא עצר בתחנה'));
  assert.equal((await call({ ...next, REASON_CONFIRM: '1' })).text, DETAILS_RECEIVED);
  assert.equal(eventLog('details_received').reason, 3);
});

test('reason confirm: unexpected key asks to confirm again', async () => {
  const params = { ...(await reachReasonStep('r7')), REASON: '1' };
  await call(params);
  assert.equal(
    (await call({ ...params, REASON_CONFIRM: '5' })).text,
    reasonConfirmRead('האוטובוס לא הגיע')
  );
});

test('reason: database error -> error message + hangup', async () => {
  mockSchedule([trip({ trip_key: 7, origin_sec: 14 * H + 5 * 60 })], [YESTERDAY_ISO]);
  const params = { ...(await reachTimeStep('r8')), TIME: '1405' };
  await call(params);
  reasonsError = { message: 'connection lost' };
  assert.equal((await call({ ...params, TIME_CONFIRM: '1' })).text, ERROR_HANGUP);
});

test('reason: the keyed code is checked against the list just read, without another read', async () => {
  const params = await reachReasonStep('r10');
  assert.equal(reasonQueries.length, 1);
  // Even if the table became unreadable, the code is checked against the list the caller heard
  reasonsError = { message: 'connection lost' };
  assert.equal((await call({ ...params, REASON: '3' })).text, reasonConfirmRead('הנהג לא עצר בתחנה'));
  assert.equal(reasonQueries.length, 1);
});

test('reason: the list is kept in memory between calls, and read again after the cache time', async () => {
  await reachReasonStep('r11');
  await reachReasonStep('r12');
  assert.equal(reasonQueries.length, 1); // second call used the kept list

  mock.timers.enable({ apis: ['Date'], now: Date.now() + REASONS_CACHE_TTL_MS + 1000 });
  try {
    await reachReasonStep('r13');
  } finally {
    mock.timers.reset();
  }
  assert.equal(reasonQueries.length, 2);
});

test('reason: no active reason in the table -> error message + hangup', async () => {
  reasonRows = REASONS.map((r) => ({ ...r, is_active: false }));
  mockSchedule([trip({ trip_key: 7, origin_sec: 14 * H + 5 * 60 })], [YESTERDAY_ISO]);
  const params = { ...(await reachTimeStep('r9')), TIME: '1405' };
  await call(params);
  assert.equal((await call({ ...params, TIME_CONFIRM: '1' })).text, ERROR_HANGUP);
  assert.equal(eventLog('no_active_reasons').callId, 'r9');
});

test('line not at the station: says so and asks again', async () => {
  mockStops(STOPS, null, LINES);
  const params = await reachLineStep('l2');
  const res = await call({ ...params, LINE: '999' });
  assert.equal(
    res.text,
    'read=t-קו 999 אינו עובר בתחנה מחלף חמד.t-נא נסה שוב.' + LINE_REENTER
  );
});

test('invalid line number (0 or more than 3 digits): asks again without DB lookup', async () => {
  mockStops(STOPS, null, LINES);
  const params = await reachLineStep('l3');
  const invalid = 'read=t-מספר הקו שהוקש אינו תקין.t-נא נסה שוב.' + LINE_REENTER;
  assert.equal((await call({ ...params, LINE: '0' })).text, invalid);
  assert.equal((await call({ ...params, LINE: '1234' })).text, invalid);
  assert.deepEqual(lineQueries, []);
});

test('line with leading zero is normalized ("048" -> "48")', async () => {
  mockStops(STOPS, null, { 48: [638] });
  const params = await reachLineStep('l4');
  assert.equal((await call({ ...params, LINE: '048' })).text, lineConfirmRead('48'));
});

test('line change with 2: asks again, new line confirmed despite the resent LINE_CONFIRM=2', async () => {
  mockStops(STOPS, null, LINES);
  const params = { ...(await reachLineStep('l5')), LINE: '960' };
  await call(params);
  assert.equal((await call({ ...params, LINE_CONFIRM: '2' })).text, 'read=' + LINE_REENTER);

  const next = { ...params, LINE: ['960', '109'], LINE_CONFIRM: '2' };
  assert.equal((await call(next)).text, lineConfirmRead('109'));
  assert.equal((await call({ ...next, LINE_CONFIRM: '1' })).text, TIME_READ);
  assert.equal(eventLog('line_confirmed').line, '109');
});

test('line database error: error message + hangup', async () => {
  mockStops(STOPS, null, LINES);
  const params = await reachLineStep('l6');
  mockStops(STOPS, { message: 'connection lost' });
  const res = await call({ ...params, LINE: '960' });
  assert.equal(res.status, 200);
  assert.equal(res.text, ERROR_HANGUP);
});

test('station change with 2: asks again, then the new station is confirmed', async () => {
  mockStops(STOPS);
  const params = { ...(await reachStationStep('s3')), STATION: '638' };
  await call(params);

  assert.equal((await call({ ...params, STATION_CONFIRM: '2' })).text, STATION_REENTER_READ);

  // Yemot resends the old STATION_CONFIRM=2 with the new STATION: must ask to confirm, not loop
  const next = { ...params, STATION: ['638', '21'], STATION_CONFIRM: '2' };
  const res = await call(next);
  // "." in the stop name ("ת. מרכזית") is replaced by a space for TTS
  assert.equal(res.text, stationConfirmRead('ת מרכזית ירושלים'));

  assert.equal((await call({ ...next, STATION_CONFIRM: '1' })).text, LINE_READ);
  assert.equal(eventLog('station_confirmed').station, 21);
});

test('station not found: says so and asks again', async () => {
  mockStops(STOPS);
  const params = await reachStationStep('s4');
  const res = await call({ ...params, STATION: '99999' });
  assert.equal(res.text, STATION_NOT_FOUND_READ);
});

test('invalid station number (0 or more than 5 digits): asks again without DB lookup', async () => {
  mockStops(STOPS);
  const params = await reachStationStep('s5');
  assert.equal((await call({ ...params, STATION: '0' })).text, STATION_INVALID_READ);
  assert.equal((await call({ ...params, STATION: '123456' })).text, STATION_INVALID_READ);
  assert.deepEqual(lookedUpCodes, []);
});

test('station database error: error message + hangup', async () => {
  mockStops(STOPS, { message: 'connection lost' });
  const params = await reachStationStep('s6');
  const res = await call({ ...params, STATION: '638' });
  assert.equal(res.status, 200);
  assert.equal(res.text, ERROR_HANGUP);
});

test('station missing: asks for the station again', async () => {
  const params = await reachStationStep('s7');
  const res = await call(params);
  assert.equal(res.text, STATION_READ);
});

test('station confirm: unexpected key asks to confirm again', async () => {
  mockStops(STOPS);
  const params = { ...(await reachStationStep('s8')), STATION: '638' };
  await call(params);
  const res = await call({ ...params, STATION_CONFIRM: '5' });
  assert.equal(res.text, stationConfirmRead('מחלף חמד'));
});

test('confirm with 1: asks for the date, masked log', async () => {
  await call({ ApiCallId: 'c2b' });
  await call({ ApiCallId: 'c2b', ID: '123456782' });
  const res = await call({ ApiCallId: 'c2b', ID: '123456782', CONFIRM: '1' });
  assert.equal(res.text, DATE_READ);

  const [entry] = receivedLogs();
  assert.equal(entry.id, '******782');
  assert.equal(entry.callId, 'c2b');
  assert.equal(entry.phone, '0501234567');
  assert.ok(!logs.join('').includes('123456782'));
});

test('change with 2: asks again, then the new ID is confirmed', async () => {
  await call({ ApiCallId: 'c2c' });
  await call({ ApiCallId: 'c2c', ID: '123456782' });
  assert.equal(
    (await call({ ApiCallId: 'c2c', ID: '123456782', CONFIRM: '2' })).text,
    REENTER_READ
  );

  // Yemot resends the old CONFIRM=2 together with the new ID: must ask to confirm, not loop
  const res = await call({ ApiCallId: 'c2c', ID: '39337423', CONFIRM: '2' });
  assert.equal(res.text, confirmRead('39337423'));

  assert.equal((await call({ ApiCallId: 'c2c', ID: '39337423', CONFIRM: '1' })).text, DATE_READ);
  assert.equal(receivedLogs()[0].id, '******423');
});

test('duplicate ID params (ID=old&ID=new): the last value is used', async () => {
  await call({ ApiCallId: 'c2e' });
  await call({ ApiCallId: 'c2e', ID: '123456782' });
  await call({ ApiCallId: 'c2e', ID: '123456782', CONFIRM: '2' });
  const res = await request(app).get(
    `/api/ivr?token=${SECRET}&ApiCallId=c2e&ID=123456782&CONFIRM=2&ID=39337423&CONFIRM=1`
  );
  // Stage is "id" (after pressing 2), so the newest ID is validated and played back
  assert.equal(res.text, confirmRead('39337423'));
});

test('unexpected confirm key: asks to confirm again', async () => {
  await call({ ApiCallId: 'c2d' });
  await call({ ApiCallId: 'c2d', ID: '123456782' });
  const res = await call({ ApiCallId: 'c2d', ID: '123456782', CONFIRM: '7' });
  assert.equal(res.text, confirmRead('123456782'));
});

test('invalid ID: retry message + read again', async () => {
  const res = await call({ ApiCallId: 'c3', ID: '123456789' });
  assert.equal(res.text, RETRY_READ);
  assert.ok(!logs.join('').includes('123456789'));
});

test('no attempt limit: keeps asking after many invalid IDs', async () => {
  for (let i = 0; i < 6; i += 1) {
    assert.equal((await call({ ApiCallId: 'c4', ID: '111' })).text, RETRY_READ);
  }
  // A valid ID still works afterwards
  assert.equal((await call({ ApiCallId: 'c4', ID: '123456782' })).text, confirmRead('123456782'));
});

test('hangup=yes: empty answer and counter reset', async () => {
  await call({ ApiCallId: 'c5', ID: '111' });
  await call({ ApiCallId: 'c5', ID: '222' });

  const res = await call({ ApiCallId: 'c5', ID: '222', hangup: 'yes' });
  assert.equal(res.status, 200);
  assert.equal(res.text, '');

  // Counter was cleared: a new wrong ID is attempt 1 again, not the final one
  assert.equal((await call({ ApiCallId: 'c5', ID: '333' })).text, RETRY_READ);
});

test('ApiHangup=yes is accepted as hangup', async () => {
  const res = await call({ ApiCallId: 'c6', ApiHangup: 'yes' });
  assert.equal(res.text, '');
});

test('missing or wrong token: 403', async () => {
  assert.equal((await request(app).get('/api/ivr').query({ ApiCallId: 'x' })).status, 403);
  assert.equal(
    (await request(app).get('/api/ivr').query({ ApiCallId: 'x', token: 'wrong' })).status,
    403
  );
});

test('unexpected error: valid Yemot answer, not 500', async () => {
  // ESM exports cannot be stubbed, so make the service's logger throw
  mock.method(console, 'log', () => {
    throw new Error('boom');
  });
  const res = await call({ ApiCallId: 'c7' });
  assert.equal(res.status, 200);
  assert.equal(res.text, 'id_list_message=t-אירעה שגיאה במערכת.t-נא נסה שוב מאוחר יותר&go_to_folder=hangup');
});

test('existing users routes are untouched (404 JSON for unknown route)', async () => {
  const res = await request(app).get('/api/nope');
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

const ARRIVAL_OPTIONS = '=ARRIVAL,no,,1,10,No,no,no';
const ARRIVAL_READ =
  'read=t-נא הקש את שעת הגעת האוטובוס לתחנה.t-שעות ודקות בארבע ספרות ולאחריו הקש סולמית' +
  ARRIVAL_OPTIONS;
const ARRIVAL_REENTER =
  't-הקש שוב את שעת ההגעה.t-שעות ודקות בארבע ספרות ולאחריו הקש סולמית' + ARRIVAL_OPTIONS;
const arrivalConfirmRead = (time) =>
  `read=t-שעת ההגעה שהוקשה היא.t-${time}.t-לאישור הקש אחת.t-לשינוי הקש שתיים=ARRIVAL_CONFIRM,no,1,1,7,No,yes,yes,,1.2`;

// Runs a call up to the arrival prompt (reason 2, late departure, confirmed)
const reachArrivalStep = async (callId, options) => {
  const params = { ...(await reachReasonStep(callId, options)), REASON: '2' };
  assert.equal((await call(params)).text, reasonConfirmRead('יציאה מאוחרת'));
  assert.equal((await call({ ...params, REASON_CONFIRM: '1' })).text, ARRIVAL_READ);
  return { ...params, REASON_CONFIRM: '1' };
};

// From here on any database access fails the call, except storing the complaint at the end
// (the trip stops were read earlier, when the trip was confirmed)
const forbidDatabase = () => {
  mock.method(supabase, 'from', () => {
    throw new Error('no database access expected');
  });
  mock.method(supabase, 'rpc', async (fn, params) => {
    if (fn === 'ivr_submit_complaint') return fakeSubmit(params);
    throw new Error('no database access expected');
  });
};

test('arrival: only reason 2 asks for it; valid time played back, 1 logs it, hangup', async () => {
  const params = await reachArrivalStep('a1');
  forbidDatabase();

  const withArrival = { ...params, ARRIVAL: '1420' };
  assert.equal((await call(withArrival)).text, arrivalConfirmRead('14:20'));
  assert.equal((await call({ ...withArrival, ARRIVAL_CONFIRM: '1' })).text, DETAILS_RECEIVED);

  const entry = eventLog('details_received');
  assert.equal(entry.callId, 'a1');
  assert.equal(entry.reason, 2);
  assert.equal(entry.tripKey, 7);
  assert.equal(entry.plannedDeparture, `${YESTERDAY_ISO}T14:05:00`);
  assert.equal(entry.actualArrival, `${YESTERDAY_ISO}T14:20:00`);
});

test('arrival: other formats are normalized (14*20, 945 -> 09:45)', async () => {
  const params = await reachArrivalStep('a2');
  assert.equal((await call({ ...params, ARRIVAL: '14*20' })).text, arrivalConfirmRead('14:20'));
  assert.equal((await call({ ...params, ARRIVAL_CONFIRM: '2' })).text, 'read=' + ARRIVAL_REENTER);
  assert.equal(
    (await call({ ...params, ARRIVAL: ['14*20', '945'], ARRIVAL_CONFIRM: '2' })).text,
    arrivalConfirmRead('09:45')
  );
});

test('arrival: earlier than the planned departure is accepted (no schedule check)', async () => {
  const params = { ...(await reachArrivalStep('a3')), ARRIVAL: '1400' };
  assert.equal((await call(params)).text, arrivalConfirmRead('14:00'));
  await call({ ...params, ARRIVAL_CONFIRM: '1' });
  assert.equal(eventLog('details_received').actualArrival, `${YESTERDAY_ISO}T14:00:00`);
});

test('arrival: after midnight (departure 23:50, arrival 00:20) is the next day', async () => {
  const twoDaysAgoIso = isoDaysBefore(1);
  const params = {
    ...(await reachArrivalStep('a4', {
      ddmm: TWO_DAYS_AGO_DDMM,
      trips: [trip({ trip_key: 8, origin_sec: 23 * H + 50 * 60, service_date: twoDaysAgoIso })],
      covered: [twoDaysAgoIso],
      time: '2350',
    })),
    ARRIVAL: '0020',
  };
  assert.equal((await call(params)).text, arrivalConfirmRead('00:20'));
  await call({ ...params, ARRIVAL_CONFIRM: '1' });
  assert.equal(eventLog('details_received').actualArrival, `${YESTERDAY_ISO}T00:20:00`);
});

test('arrival: future time is rejected', async () => {
  // Trip today at 00:01; assumes the test does not run between 00:00 and 00:01 or at 23:59
  const params = await reachArrivalStep('a5', {
    ddmm: TODAY_DDMM,
    trips: [trip({ trip_key: 1, origin_sec: 60, service_date: TODAY_ISO })],
    covered: [TODAY_ISO],
    time: '0001',
  });
  assert.equal(
    (await call({ ...params, ARRIVAL: '2359' })).text,
    'read=t-השעה שהוקשה עדיין לא הגיעה.t-נא נסה שוב.' + ARRIVAL_REENTER
  );
});

test('arrival: invalid format -> "invalid", asks again', async () => {
  const params = await reachArrivalStep('a6');
  const invalid = 'read=t-השעה שהוקשה אינה תקינה.t-נא נסה שוב.' + ARRIVAL_REENTER;
  for (const arrival of ['12', '2460', '2400', '14050', '*1420']) {
    assert.equal((await call({ ...params, ARRIVAL: arrival })).text, invalid, arrival);
  }
});

test('arrival change with 2: new time confirmed despite the resent ARRIVAL_CONFIRM=2', async () => {
  const params = { ...(await reachArrivalStep('a7')), ARRIVAL: '1420' };
  await call(params);
  assert.equal((await call({ ...params, ARRIVAL_CONFIRM: '2' })).text, 'read=' + ARRIVAL_REENTER);

  const next = { ...params, ARRIVAL: ['1420', '1430'], ARRIVAL_CONFIRM: '2' };
  assert.equal((await call(next)).text, arrivalConfirmRead('14:30'));
  assert.equal((await call({ ...next, ARRIVAL_CONFIRM: '1' })).text, DETAILS_RECEIVED);
  assert.equal(eventLog('details_received').actualArrival, `${YESTERDAY_ISO}T14:30:00`);
});

test('arrival confirm: unexpected key asks to confirm again', async () => {
  const params = { ...(await reachArrivalStep('a8')), ARRIVAL: '1420' };
  await call(params);
  assert.equal((await call({ ...params, ARRIVAL_CONFIRM: '5' })).text, arrivalConfirmRead('14:20'));
});

// ---------------------------------------------------------------------------------------
// Storing the complaint (ivr_submit_complaint) at the end of the call
// ---------------------------------------------------------------------------------------

const SAVE_FAILED =
  'id_list_message=t-אירעה שגיאה ולא הצלחנו לשמור את התלונה.t-נא נסה שוב מאוחר יותר&go_to_folder=hangup';
const PHONE_HANGUP =
  'id_list_message=t-לא ניתן להגיש תלונה ממספר חסוי או לא מזוהה.t-נא התקשר ממספר מזוהה&go_to_folder=hangup';

// Runs a whole call with reason 1 (not late departure). Returns the final answer.
const completeWithReason1 = async (callId, options) => {
  const params = { ...(await reachReasonStep(callId, options)), REASON: '1' };
  await call(params);
  return call({ ...params, REASON_CONFIRM: '1' });
};

// Runs a call with reason 2 up to the arrival; returns the params of the last request (14:20 confirmed)
const lateDepartureFinalParams = async (callId, options) => {
  const params = { ...(await reachArrivalStep(callId, options)), ARRIVAL: '1420' };
  assert.equal((await call(params)).text, arrivalConfirmRead('14:20'));
  return { ...params, ARRIVAL_CONFIRM: '1' };
};

test('complaint: a new user is created as ישראל ישראלי with the caller phone', async () => {
  assert.equal((await completeWithReason1('k1')).text, DETAILS_RECEIVED);

  assert.deepEqual(fakeDb.users, [
    { id: 1, tz: '123456782', phone: '0501234567', first_name: 'ישראל', last_name: 'ישראלי' },
  ]);
  assert.equal(fakeDb.complaints[0].user_id, 1);
  assert.equal(eventLog('details_received').userCreated, true);
});

test('complaint: an existing user (same tz) is used, not duplicated, phone unchanged', async () => {
  fakeDb.users.push({ id: 41, tz: '123456782', phone: '0529999999', first_name: 'דנה', last_name: 'כהן' });
  assert.equal((await completeWithReason1('k2')).text, DETAILS_RECEIVED);

  assert.equal(fakeDb.users.length, 1);
  assert.equal(fakeDb.users[0].phone, '0529999999');
  assert.equal(fakeDb.complaints[0].user_id, 41);
  assert.equal(eventLog('details_received').userCreated, false);
});

test('complaint: other reason -> all fields stored, both arrival times empty', async () => {
  assert.equal((await completeWithReason1('k3')).text, DETAILS_RECEIVED);

  assert.equal(submitCalls.length, 1);
  assert.equal(fakeDb.complaints.length, 1);
  const { submitted_at, ...stored } = fakeDb.complaints[0];
  assert.deepEqual(stored, {
    complaint_id: 1,
    user_id: 1,
    call_id: 'k3',
    incident_date: YESTERDAY_ISO,
    line_number: '960',
    waiting_stop_code: 638,
    waiting_stop_name: 'מחלף חמד',
    origin_stop_code: 100,
    origin_stop_name: 'תחנת מוצא',
    destination_stop_code: 200,
    destination_stop_name: 'תחנת יעד',
    reason_id: 1,
    agency_name: 'אגד',
    planned_departure_at: `${YESTERDAY_ISO}T14:05:00`,
    route_desc: null,
    hist_trip_key: 7,
    planned_arrival_at: null,
    actual_arrival_at: null,
    status: 'new',
    updated_at: null,
  });
  assert.ok(!Number.isNaN(Date.parse(submitted_at)));
  // status / updated_at are left to the column defaults, never sent
  assert.ok(!('p_status' in submitCalls[0]) && !('p_updated_at' in submitCalls[0]));
});

test('complaint: reason 2 -> planned arrival at the waiting stop and keyed arrival stored', async () => {
  const params = await lateDepartureFinalParams('k4');
  assert.equal((await call(params)).text, DETAILS_RECEIVED);

  const [stored] = fakeDb.complaints;
  assert.equal(stored.reason_id, 2);
  // Trip leaves its origin at 14:05, reaches 638 (2nd stop) 10 minutes later
  assert.equal(stored.planned_arrival_at, `${YESTERDAY_ISO}T14:15:00`);
  assert.equal(stored.actual_arrival_at, `${YESTERDAY_ISO}T14:20:00`);
  assert.equal(stored.status, 'new');
  assert.equal(stored.updated_at, null);
  assert.equal(stored.call_id, 'k4');
});

test('complaint: the trip stops are read once, only origin / last / waiting stop rows', async () => {
  await completeWithReason1('k5');
  assert.deepEqual(histQueries, [
    {
      filters: { trip_key: 7, service_date: YESTERDAY_ISO },
      or: 'stop_sequence.eq.1,is_last_stop.is.true,stop_code.eq.638',
      orderBy: 'stop_sequence',
    },
  ]);
});

test('complaint: circular line -> first boardable visit of the waiting stop', async () => {
  // 638 is both the origin (boarding) and the last stop (no pickup)
  const circular = trip({
    trip_key: 11,
    origin_sec: 14 * H + 5 * 60,
    pattern: [
      { code: 638, offset: 0 },
      { code: 300, offset: 1200 },
      { code: 638, offset: 2400, pickup: 1 },
    ],
  });
  const params = await lateDepartureFinalParams('k6', { trips: [circular] });
  assert.equal((await call(params)).text, DETAILS_RECEIVED);

  const [stored] = fakeDb.complaints;
  assert.equal(stored.origin_stop_code, 638);
  assert.equal(stored.destination_stop_code, 638);
  assert.equal(stored.planned_arrival_at, `${YESTERDAY_ISO}T14:05:00`);
});

test('complaint: repeated final request (same call_id) -> one complaint, same answer', async () => {
  const params = await lateDepartureFinalParams('k7');
  // Two at the same moment, then one more later
  const [first, second] = await Promise.all([call(params), call(params)]);
  const third = await call(params);

  for (const res of [first, second, third]) assert.equal(res.text, DETAILS_RECEIVED);
  assert.equal(submitCalls.length, 1);
  assert.equal(fakeDb.complaints.length, 1);
});

test('complaint: a call_id already stored is not stored again (e.g. state lost)', async () => {
  fakeDb.complaints.push({ complaint_id: 9, call_id: 'k8' });
  assert.equal((await completeWithReason1('k8')).text, DETAILS_RECEIVED);
  assert.equal(fakeDb.complaints.length, 1);
  assert.equal(eventLog('details_received').created, false);
});

test('complaint: database failure -> "could not store", masked ID only in the log', async () => {
  submitError = {
    code: '23514',
    message: 'new row for relation "complaints" violates check constraint',
    details: 'Failing row contains (123456782, 0501234567)',
  };
  const params = await lateDepartureFinalParams('k9');
  assert.equal((await call(params)).text, SAVE_FAILED);
  // Repeated by Yemot: same answer, no second attempt
  assert.equal((await call(params)).text, SAVE_FAILED);
  assert.equal(submitCalls.length, 1);

  assert.equal(eventLog('details_received'), undefined);
  const failure = eventLog('complaint_save_failed');
  assert.equal(failure.id, '******782');
  assert.equal(failure.code, '23514');
  assert.ok(!logs.join('\n').includes('123456782'));
});

test('complaint: trip stops failed during the call -> read once more at the end', async () => {
  histErrors = [{ message: 'timeout' }];
  assert.equal((await completeWithReason1('k10')).text, DETAILS_RECEIVED);
  assert.equal(histQueries.length, 2);
  assert.equal(eventLog('trip_stops_prefetch_failed').reason, 'timeout');
  assert.equal(fakeDb.complaints[0].origin_stop_code, 100);
});

test('complaint: trip stops cannot be read at all -> "could not store"', async () => {
  histErrors = [{ message: 'timeout' }, { message: 'timeout' }];
  assert.equal((await completeWithReason1('k11')).text, SAVE_FAILED);
  assert.equal(submitCalls.length, 0);
  assert.equal(eventLog('complaint_save_failed').id, '******782');
});

test('complaint: trip stops are read while the caller hears the reasons, not at the end', async () => {
  let release;
  histGate = new Promise((resolve) => {
    release = resolve;
  });

  // The reasons prompt is answered while the trip stops query is still pending
  const params = { ...(await reachReasonStep('k12')), REASON: '1' };
  assert.equal(histQueries.length, 1);
  assert.equal(histAnswered, false);

  release();
  await call(params);
  assert.equal((await call({ ...params, REASON_CONFIRM: '1' })).text, DETAILS_RECEIVED);
  // Not read again at the end
  assert.equal(histQueries.length, 1);
});

test('complaint: ApiTime (Unix seconds) is the dial time; it does not replace the keyed TIME', async () => {
  const dialed = Math.floor(Date.now() / 1000) - 600;
  extraParams = { ApiTime: String(dialed) };
  assert.equal((await completeWithReason1('k13')).text, DETAILS_RECEIVED);

  assert.equal(fakeDb.complaints[0].submitted_at, new Date(dialed * 1000).toISOString());
  assert.equal(eventLog('details_received').time, '14:05');
});

test('complaint: missing or invalid ApiTime -> server time of the first request', async () => {
  const start = Date.now();
  extraParams = { ApiTime: 'abc' };
  await completeWithReason1('k14');
  const submitted = Date.parse(fakeDb.complaints[0].submitted_at);
  assert.ok(submitted >= start - 1000 && submitted <= Date.now());
});

test('phone: hidden / empty / unrecognized number -> message + hangup before the ID', async () => {
  for (const [i, phone] of ['', 'Restricted', '12345', '0501234'].entries()) {
    const res = await call({ ApiCallId: `p1-${i}`, ApiPhone: phone });
    assert.equal(res.text, PHONE_HANGUP, phone);
  }
  const res = await request(app).get('/api/ivr').query({ token: SECRET, ApiCallId: 'p1-none' });
  assert.equal(res.text, PHONE_HANGUP);
  assert.equal(eventLog('phone_not_identified').callId, 'p1-0');
});

test('phone: international and landline numbers are stored as 0 + 8-9 digits', async () => {
  const { normalizeCallerPhone } = await import('../src/services/users.service.js');
  assert.equal(normalizeCallerPhone('972501234567'), '0501234567');
  assert.equal(normalizeCallerPhone('+972-50-1234567'), '0501234567');
  assert.equal(normalizeCallerPhone('00972501234567'), '0501234567');
  assert.equal(normalizeCallerPhone('97221234567'), '021234567');
  assert.equal(normalizeCallerPhone('021234567'), '021234567');
  assert.equal(normalizeCallerPhone('050-123-4567'), '0501234567');
  assert.equal(normalizeCallerPhone('15551234567'), null);
  assert.equal(normalizeCallerPhone(undefined), null);

  extraParams = { ApiPhone: '972501234567' };
  assert.equal((await completeWithReason1('p2')).text, DETAILS_RECEIVED);
  assert.equal(fakeDb.users[0].phone, '0501234567');
});

test('phone: a 9-digit landline can complain', async () => {
  extraParams = { ApiPhone: '021234567' };
  assert.equal((await completeWithReason1('p3')).text, DETAILS_RECEIVED);
  assert.equal(fakeDb.users[0].phone, '021234567');
});
