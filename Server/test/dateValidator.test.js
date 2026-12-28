import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateIncidentDate,
  validateIsoIncidentDate,
  parseIncidentDateInput,
  TODAY_KEY,
  formatHebrewDate,
  todayInIsrael,
} from '../src/services/dateValidator.js';

// 23 Nov 2026, 12:00 Israel time (UTC+2)
const NOW = new Date('2026-11-23T10:00:00Z');

test('today is valid', () => {
  assert.deepEqual(validateIncidentDate('2311', NOW), {
    valid: true,
    date: '2026-11-23',
    year: 2026,
    month: 11,
    day: 23,
  });
});

test('30 days back is valid, 31 days back is out of range', () => {
  assert.equal(validateIncidentDate('2410', NOW).date, '2026-10-24'); // 30 days
  assert.equal(validateIncidentDate('2310', NOW).reason, 'out_of_range'); // 31 days
});

test('DDMM later than today belongs to last year, so it is out of range', () => {
  assert.equal(validateIncidentDate('2411', NOW).reason, 'out_of_range'); // 24/11/2025
  assert.equal(validateIncidentDate('0112', NOW).reason, 'out_of_range');
});

test('year boundary: early January accepts late December of last year', () => {
  const jan5 = new Date('2027-01-05T10:00:00Z');
  assert.equal(validateIncidentDate('2012', jan5).date, '2026-12-20');
  assert.equal(validateIncidentDate('0501', jan5).date, '2027-01-05');
});

test('bad format: not 4 digits', () => {
  for (const value of ['', '123', '12345', '23/11', 'abcd', undefined]) {
    assert.equal(validateIncidentDate(value, NOW).reason, 'bad_format', String(value));
  }
});

test('days that do not exist are rejected', () => {
  assert.equal(validateIncidentDate('0013', NOW).reason, 'bad_date');
  assert.equal(validateIncidentDate('0011', NOW).reason, 'bad_date'); // day 0
  assert.equal(validateIncidentDate('3111', NOW).reason, 'bad_date'); // 31 November
  const mar10 = new Date('2027-03-10T10:00:00Z');
  assert.equal(validateIncidentDate('2902', mar10).reason, 'bad_date'); // 2027 is not leap
});

test('"today" follows Israel time, not UTC', () => {
  // 23:30 UTC on 23 Nov is already 24 Nov in Israel
  assert.deepEqual(todayInIsrael(new Date('2026-11-23T23:30:00Z')), {
    year: 2026,
    month: 11,
    day: 24,
  });
});

const todayResult = (year, month, day) => ({
  valid: true,
  date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  year,
  month,
  day,
});

test('TODAY_KEY is "1"', () => {
  assert.equal(TODAY_KEY, '1');
});

test('"1" is today (Israel time), same shape as validateIncidentDate', () => {
  assert.deepEqual(parseIncidentDateInput('1', NOW), todayResult(2026, 11, 23));
  assert.deepEqual(parseIncidentDateInput('1', NOW), validateIncidentDate('2311', NOW));
  // End of month
  assert.deepEqual(
    parseIncidentDateInput('1', new Date('2026-10-31T09:00:00Z')),
    todayResult(2026, 10, 31)
  );
  // 1 January
  assert.deepEqual(
    parseIncidentDateInput('1', new Date('2027-01-01T08:00:00Z')),
    todayResult(2027, 1, 1)
  );
});

test('"1" near midnight UTC follows the Israel date', () => {
  // 22:30 UTC on 23 Nov = 00:30 on 24 Nov in Israel (UTC+2)
  assert.deepEqual(
    parseIncidentDateInput('1', new Date('2026-11-23T22:30:00Z')),
    todayResult(2026, 11, 24)
  );
  // 31 Dec 22:30 UTC = 1 Jan 00:30 in Israel: new year
  assert.deepEqual(
    parseIncidentDateInput('1', new Date('2026-12-31T22:30:00Z')),
    todayResult(2027, 1, 1)
  );
  // 21:30 UTC on 23 Nov is still 23 Nov in Israel
  assert.deepEqual(
    parseIncidentDateInput('1', new Date('2026-11-23T21:30:00Z')),
    todayResult(2026, 11, 23)
  );
});

test('"1" with spaces is today', () => {
  assert.deepEqual(parseIncidentDateInput(' 1 ', NOW), todayResult(2026, 11, 23));
});

test('other short inputs are bad format', () => {
  for (const value of ['0', '2', '9', '11', '111', '', undefined]) {
    assert.deepEqual(
      parseIncidentDateInput(value, NOW),
      { valid: false, reason: 'bad_format' },
      String(value)
    );
  }
});

test('4 digits behave as validateIncidentDate', () => {
  for (const value of ['2311', '2410', '2310', '2411', '3111', '0013', '12345']) {
    assert.deepEqual(
      parseIncidentDateInput(value, NOW),
      validateIncidentDate(value, NOW),
      value
    );
  }
});

test('formatHebrewDate', () => {
  assert.equal(formatHebrewDate({ year: 2026, month: 11, day: 15 }), '15 בנובמבר 2026');
  assert.equal(formatHebrewDate({ year: 2027, month: 1, day: 3 }), '3 בינואר 2027');
});

test('full date (web form): within the last 30 days, Israel time', () => {
  assert.deepEqual(validateIsoIncidentDate('2026-11-23', NOW), todayResult(2026, 11, 23));
  assert.deepEqual(validateIsoIncidentDate('2026-10-24', NOW), todayResult(2026, 10, 24));
  for (const value of ['2026-10-23', '2026-11-24', '2025-11-23', '2027-11-23']) {
    assert.deepEqual(validateIsoIncidentDate(value, NOW), { valid: false, reason: 'out_of_range' }, value);
  }
});

test('full date (web form): bad format and dates that do not exist', () => {
  for (const value of ['2311', '23/11/2026', '2026-11-3', '', undefined]) {
    assert.deepEqual(validateIsoIncidentDate(value, NOW), { valid: false, reason: 'bad_format' }, String(value));
  }
  for (const value of ['2026-11-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-11-00']) {
    assert.deepEqual(validateIsoIncidentDate(value, NOW), { valid: false, reason: 'bad_date' }, value);
  }
});
