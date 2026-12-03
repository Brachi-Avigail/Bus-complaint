// Planned departure time keyed on the phone, checked against the incident date.
// Pure functions, no dependencies besides dateValidator.
//
// Timestamps here are "local" Israel wall-clock times without a zone, as stored in the
// schedule (e.g. '2026-11-20T14:05:00'). They are handled as UTC milliseconds only
// for arithmetic, so no time-zone conversion happens by accident.

import { nowInIsrael } from './dateValidator.js';

// Allowed difference between the keyed time and the planned time, each way
export const TIME_TOLERANCE_MIN = 2;
const MINUTE_MS = 60 * 1000;

const pad2 = (n) => String(n).padStart(2, '0');

// Accepted: HHMM / HMM (keypad), HH*MM / H*MM (keypad, * as separator), HH:MM, HH.MM
const TIME_PATTERNS = [/^(\d{1,2})(\d{2})$/, /^(\d{1,2})[*:.](\d{2})$/];

/**
 * Normalizes a keyed time to HH:MM.
 * '1405', '14*05', '14:05', '14.05' -> '14:05'; '945' -> '09:45'.
 * Returns { valid: true, time: 'HH:MM', hour, minute }
 * or { valid: false, reason: 'bad_format' | 'bad_time' }.
 */
export const parseDepartureTime = (raw) => {
  const input = String(raw ?? '').trim();
  const match = TIME_PATTERNS.map((p) => input.match(p)).find(Boolean);
  if (!match) return { valid: false, reason: 'bad_format' };

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return { valid: false, reason: 'bad_time' };

  return { valid: true, time: `${pad2(hour)}:${pad2(minute)}`, hour, minute };
};

// Local timestamp string <-> milliseconds ('2026-11-20T14:05:00' <-> number)
export const localToMs = (local) => Date.parse(`${String(local).slice(0, 19)}Z`);
export const msToLocal = (ms) => new Date(ms).toISOString().slice(0, 19);

// Now in Israel as a local timestamp string
export const israelLocalNow = (now = new Date()) => {
  const t = nowInIsrael(now);
  return msToLocal(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second));
};

/**
 * Combines the incident date (YYYY-MM-DD) and a keyed time (HH:MM) in Israel time.
 * Returns:
 *   at        the keyed moment ('YYYY-MM-DDTHH:MM:00')
 *   inFuture  true when it is later than now
 *   from, to  search window: at -/+ TIME_TOLERANCE_MIN, never later than now
 */
export const departureWindow = (date, time, now = new Date()) => {
  const atMs = localToMs(`${date}T${time}:00`);
  const nowMs = localToMs(israelLocalNow(now));
  const toleranceMs = TIME_TOLERANCE_MIN * MINUTE_MS;
  return {
    at: msToLocal(atMs),
    inFuture: atMs > nowMs,
    from: msToLocal(atMs - toleranceMs),
    to: msToLocal(Math.min(atMs + toleranceMs, nowMs)),
  };
};

// An arrival keyed more than this before the departure means the next day
const NEXT_DAY_THRESHOLD_MS = 12 * 60 * MINUTE_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * Puts a keyed arrival time (HH:MM) on a date, relative to the trip's planned departure
 * from its origin ('YYYY-MM-DDTHH:MM:SS', local Israel time). No schedule lookup.
 * Same date as the departure, unless the time is more than 12 hours earlier than the
 * departure: then it is after midnight, the next day (departure 23:50, arrival 00:20).
 * A slightly earlier time (14:03 for a 14:05 departure) stays on the same date.
 * Returns { at: 'YYYY-MM-DDTHH:MM:00', inFuture }.
 */
export const arrivalDateTime = (departureAt, arrivalTime, now = new Date()) => {
  const departureMs = localToMs(departureAt);
  let atMs = localToMs(`${String(departureAt).slice(0, 10)}T${arrivalTime}:00`);
  if (atMs < departureMs - NEXT_DAY_THRESHOLD_MS) atMs += DAY_MS;
  return { at: msToLocal(atMs), inFuture: atMs > localToMs(israelLocalNow(now)) };
};

// Moves a local timestamp by whole days ('2026-11-20T14:05:00', 7 -> '2026-11-27T14:05:00')
export const shiftLocal = (local, days) => msToLocal(localToMs(local) + days * DAY_MS);

// Whole days from one date (YYYY-MM-DD) to another: ('2026-11-20', '2026-11-27') -> 7
export const daysBetween = (fromDate, toDate) =>
  Math.round((localToMs(`${toDate}T00:00:00`) - localToMs(`${fromDate}T00:00:00`)) / DAY_MS);

/**
 * From the trips found in the window, keeps the closest one per direction
 * (closest first). One result = unambiguous; several = ask for the direction.
 * trips: [{ origin_departure_at, direction_id, ... }]
 */
export const closestTripPerDirection = (trips, at) => {
  const atMs = localToMs(at);
  const distance = (trip) => Math.abs(localToMs(trip.origin_departure_at) - atMs);
  const byDirection = new Map();
  for (const trip of [...trips].sort((a, b) => distance(a) - distance(b))) {
    if (!byDirection.has(trip.direction_id)) byDirection.set(trip.direction_id, trip);
  }
  return [...byDirection.values()];
};
