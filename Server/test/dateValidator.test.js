import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateIncidentDate,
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

test('formatHebrewDate', () => {
  assert.equal(formatHebrewDate({ year: 2026, month: 11, day: 15 }), '15 בנובמבר 2026');
  assert.equal(formatHebrewDate({ year: 2027, month: 1, day: 3 }), '3 בינואר 2027');
});
