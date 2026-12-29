import { describe, expect, test } from 'vitest';
import {
  change, checkLine, chooseStop, chooseTrip, dateLimits, emptyForm, setLines, setServerErrors, setTrips, toPayload, tripQuery, typeStop, validate,
} from './formState.js';

const TRIP_A = { directionId: 0, destination: 'ירושלים', plannedDepartureAt: '2026-12-24T14:05:00' };
const TRIP_B = { directionId: 1, destination: 'תל אביב', plannedDepartureAt: '2026-12-24T14:06:00' };
const yesterday = () => {
  const { max } = dateLimits();
  return new Date(Date.parse(max) - 86400e3).toISOString().slice(0, 10);
};
const filled = () => {
  let s = chooseStop(emptyForm(), { code: 638, name: 'מחלף חמד' });
  s = setLines(s, { code: 638, name: 'מחלף חמד', lines: ['59', '480'] });
  for (const [k, v] of Object.entries({
    date: yesterday(), line: '480', time: '14:05', reason: '1', tz: '123456782', firstName: 'א', lastName: 'ב',
    phone: '050-1234567', email: 'a@b.co',
  })) s = change(s, k, v);
  return setTrips(s, { trips: [TRIP_A], substitutedFrom: null });
};

describe('changes clear only what depends on them', () => {
  test('one trip is chosen at once; a personal detail changes nothing else', () => {
    const s = change(filled(), 'phone', '021234567');
    expect(s.trip).toBe(TRIP_A);
    expect(s.trips).toEqual([TRIP_A]);
  });
  test('date, line and time drop the found trips and the "no trip" error', () => {
    for (const field of ['date', 'line', 'time']) {
      const s = change({ ...filled(), errors: { time: 'NO_TRIP', email: 'EMAIL_INVALID' } }, field, 'x');
      expect(s.trips).toBeNull();
      expect(s.errors).toEqual({ email: 'EMAIL_INVALID' });
      expect(s.values.tz).toBe('123456782');
    }
  });
  test('a missing time stays marked when the stop changes', () => {
    const s = { ...filled(), errors: { time: 'REQUIRED', line: 'LINE_NOT_AT_STOP' } };
    expect(typeStop(s, '7').errors).toEqual({ time: 'REQUIRED' });
  });
  test('new stop: the typed line stays, and is marked if it does not stop there', () => {
    const next = chooseStop(filled(), { code: 7, name: 'אחרת' });
    expect(next.lines).toBeNull();
    expect(setLines(next, { code: 7, name: 'אחרת', lines: ['480'] }).values.line).toBe('480');
    const wrong = checkLine(setLines(next, { code: 7, name: 'אחרת', lines: ['1'] }));
    expect(wrong.values.line).toBe('480');
    expect(wrong.errors).toEqual({ line: 'LINE_NOT_AT_STOP' });
    expect(validate(wrong)).toEqual({ line: 'LINE_NOT_AT_STOP' });
    expect(tripQuery(wrong)).toBeNull();
    expect(setLines(next, { code: 638, name: 'ישן', lines: ['1'] })).toBe(next); // late answer of the old stop
  });
  test('a line can be typed before the lines of the stop are loaded', () => {
    const s = change({ ...filled(), lines: null }, 'line', ' 048 0א');
    expect(checkLine(s)).toBe(s);
    expect(validate(s)).toEqual({});
    expect(tripQuery(s).line).toBe('480א');
    expect(toPayload(s).line).toBe('480א');
  });
  test('typing in the stop field cancels the chosen stop', () => {
    const s = typeStop(filled(), '63');
    expect(s.values.stop).toBeNull();
    expect(validate(s).stop).toBe('STOP_NOT_SELECTED');
  });
  test('arrival time is kept only for a late departure', () => {
    const late = change(change(filled(), 'reason', '2'), 'arrival', '14:50');
    expect(toPayload(late).arrivalTime).toBe('14:50');
    expect(change(late, 'reason', '3').values.arrival).toBe('');
  });
  test('the chosen direction survives a new search; two directions need a choice', () => {
    const two = setTrips(filled(), { trips: [TRIP_A, TRIP_B], substitutedFrom: null });
    expect(two.trip).toBe(TRIP_A);
    const open = { ...two, trip: null };
    expect(validate(open)).toEqual({ direction: 'DIRECTION_REQUIRED' });
    expect(validate(chooseTrip(open, TRIP_B))).toEqual({});
  });
});

describe('validate and send', () => {
  test('empty form: every field at once', () => {
    expect(Object.keys(validate(emptyForm()))).toEqual([
      'date', 'stop', 'line', 'time', 'reason', 'tz', 'firstName', 'lastName', 'phone', 'email',
    ]);
  });
  test('filled form is valid; one wrong detail gives one error', () => {
    expect(validate(filled())).toEqual({});
    expect(validate(change(filled(), 'tz', '123456789'))).toEqual({ tz: 'INVALID_ID' });
    expect(validate(change(filled(), 'date', '2020-01-01'))).toEqual({ date: 'DATE_OUT_OF_RANGE' });
    expect(validate(change(filled(), 'reason', '2'))).toEqual({ arrival: 'REQUIRED' });
  });
  test('payload: the trip only while it is shown', () => {
    expect(toPayload(filled(), 't')).toMatchObject({
      stop: '638', directionId: 0, plannedDepartureAt: TRIP_A.plannedDepartureAt, reasonId: 1, captchaToken: 't',
    });
    expect(toPayload(change(filled(), 'time', '14:06'))).not.toHaveProperty('plannedDepartureAt');
  });
  test('server errors keep all values; a changed trip is dropped', () => {
    const s = setServerErrors(filled(), [{ field: 'direction', code: 'TRIP_CHANGED' }]);
    expect(s.trip).toBeNull();
    expect(s.values).toEqual(filled().values);
  });
  test('trip search waits for four right values', () => {
    expect(tripQuery(filled())).toEqual({ date: yesterday(), stop: '638', line: '480', time: '14:05' });
    expect(tripQuery(change(filled(), 'time', ''))).toBeNull();
    expect(tripQuery(emptyForm())).toBeNull();
  });
  test('date limits: 30 days back, Israel date', () => {
    expect(dateLimits(new Date('2026-12-27T23:00:00Z'))).toEqual({ min: '2026-11-28', max: '2026-12-28' });
  });
});
