import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDepartureTime,
  departureWindow,
  closestTripPerDirection,
  israelLocalNow,
  TIME_TOLERANCE_MIN,
  arrivalDateTime,
} from '../src/services/departureTime.js';

// 23 Nov 2026, 12:00 Israel time (UTC+2)
const NOW = new Date('2026-11-23T10:00:00Z');

test('common formats are normalized to HH:MM', () => {
  for (const raw of ['1405', '14*05', '14:05', '14.05', ' 1405 ']) {
    assert.equal(parseDepartureTime(raw).time, '14:05', raw);
  }
  assert.equal(parseDepartureTime('945').time, '09:45');
  assert.equal(parseDepartureTime('9*45').time, '09:45');
  assert.equal(parseDepartureTime('0005').time, '00:05');
  assert.deepEqual(parseDepartureTime('2359'), { valid: true, time: '23:59', hour: 23, minute: 59 });
});

test('invalid format or impossible time is rejected', () => {
  for (const raw of ['', '1', '12', '14050', '14*5', '*1405', '14**05', 'abcd', undefined]) {
    assert.equal(parseDepartureTime(raw).reason, 'bad_format', String(raw));
  }
  // GTFS allows 24:00+, but a keyed clock time does not
  for (const raw of ['2400', '2510', '1260', '9*60']) {
    assert.equal(parseDepartureTime(raw).reason, 'bad_time', raw);
  }
});

test('israelLocalNow uses Israel time, also in summer (UTC+3)', () => {
  assert.equal(israelLocalNow(NOW), '2026-11-23T12:00:00');
  assert.equal(israelLocalNow(new Date('2026-07-01T21:30:00Z')), '2026-07-02T00:30:00');
});

test('window: keyed time +/- tolerance, in Israel time', () => {
  assert.equal(TIME_TOLERANCE_MIN, 2);
  assert.deepEqual(departureWindow('2026-11-22', '14:05', NOW), {
    at: '2026-11-22T14:05:00',
    inFuture: false,
    from: '2026-11-22T14:03:00',
    to: '2026-11-22T14:07:00',
  });
});

test('window crossing midnight spans two dates', () => {
  const w = departureWindow('2026-11-22', '00:01', NOW);
  assert.equal(w.from, '2026-11-21T23:59:00');
  assert.equal(w.to, '2026-11-22T00:03:00');
});

test('future: later than now (Israel time) is rejected; now itself is not', () => {
  assert.equal(departureWindow('2026-11-23', '12:01', NOW).inFuture, true);
  assert.equal(departureWindow('2026-11-23', '12:00', NOW).inFuture, false);
  // 11:00 UTC is already 13:00 in Israel: a UTC comparison would wrongly call 12:30 future
  assert.equal(departureWindow('2026-11-23', '12:30', new Date('2026-11-23T11:00:00Z')).inFuture, false);
});

test('window never reaches past now', () => {
  assert.equal(departureWindow('2026-11-23', '11:59', NOW).to, '2026-11-23T12:00:00');
});

test('closest trip per direction, closest direction first', () => {
  const trips = [
    { trip_key: 1, direction_id: 0, origin_departure_at: '2026-11-22T14:03:00' },
    { trip_key: 2, direction_id: 0, origin_departure_at: '2026-11-22T14:05:00' },
    { trip_key: 3, direction_id: 1, origin_departure_at: '2026-11-22T14:06:00' },
  ];
  const result = closestTripPerDirection(trips, '2026-11-22T14:05:00');
  assert.deepEqual(result.map((t) => t.trip_key), [2, 3]);
  assert.deepEqual(closestTripPerDirection(trips.slice(0, 2), '2026-11-22T14:04:00').length, 1);
});

test('arrival: same date as the departure; slightly earlier stays on that date', async () => {
  assert.deepEqual(arrivalDateTime('2026-11-22T14:05:00', '14:20', NOW), {
    at: '2026-11-22T14:20:00',
    inFuture: false,
  });
  assert.equal(arrivalDateTime('2026-11-22T14:05:00', '14:00', NOW).at, '2026-11-22T14:00:00');
  // Up to 12 hours earlier: same date
  assert.equal(arrivalDateTime('2026-11-22T14:05:00', '02:05', NOW).at, '2026-11-22T02:05:00');
});

test('arrival: more than 12 hours before the departure is after midnight, next day', async () => {
  assert.equal(arrivalDateTime('2026-11-21T23:50:00', '00:20', NOW).at, '2026-11-22T00:20:00');
  assert.equal(arrivalDateTime('2026-11-21T14:05:00', '02:04', NOW).at, '2026-11-22T02:04:00');
});

test('arrival: later than now (Israel time) is in the future', async () => {
  assert.equal(arrivalDateTime('2026-11-23T11:00:00', '12:01', NOW).inFuture, true);
  assert.equal(arrivalDateTime('2026-11-23T11:00:00', '12:00', NOW).inFuture, false);
  // Later today -> future
  assert.equal(arrivalDateTime('2026-11-23T11:50:00', '23:00', NOW).inFuture, true);
  // After midnight of a departure today is tomorrow -> future
  assert.equal(arrivalDateTime('2026-11-23T23:50:00', '00:20', NOW).inFuture, true);
});
