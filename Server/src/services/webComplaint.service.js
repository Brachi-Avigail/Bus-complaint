// Public web form: trip search and submission. The rules are the ones of the IVR
// (complaintChecks.service.js); here they are collected into one list of errors, so the form
// can mark every wrong detail at once.

import {
  checkArrival,
  checkLineAtStop,
  checkStop,
  buildComplaintRecord,
  findTripCandidates,
  readTripStops,
  LATE_DEPARTURE_REASON_ID,
} from './complaintChecks.service.js';
import { publishComplaintCreated } from './complaintEvents.js';
import { submitComplaint } from './complaints.service.js';
import { normalizeContactPhone, normalizeEmail, normalizeName } from './contactValidator.js';
import { validateIsoIncidentDate } from './dateValidator.js';
import { parseDepartureTime } from './departureTime.js';
import { sendComplaintReceipt } from './email.service.js';
import { validateIsraeliId } from './idValidator.js';
import { routeEnds } from './lines.service.js';
import { getActiveReasons } from './reasons.service.js';
import { verifyCaptcha } from './turnstile.service.js';
import { AppError } from '../utils/AppError.js';

/** Error the form can read: { success: false, code, errors?: [{ field, code }] }. */
export class PublicError extends AppError {
  constructor(code, statusCode, errors) {
    super(code, statusCode);
    this.code = code;
    this.errors = errors;
  }
}

// Field that has to be corrected for each code of findTripCandidates
const TRIP_ERROR_FIELD = { TIME_IN_FUTURE: 'time', NO_TRIP: 'time', SCHEDULE_UNAVAILABLE: 'date' };

const isEmpty = (value) => String(value ?? '').trim() === '';

/**
 * Checks date, stop, line and time, and finds the trips. A check that needs a wrong value is
 * skipped: with a wrong stop, the line and the trip are checked only after the correction.
 * @returns {Promise<{ errors: Array<{ field, code }>, date?, station?, line?, found? }>}
 */
const checkTrip = async (input) => {
  const errors = [];
  const add = (field, code) => errors.push({ field, code });
  for (const field of ['date', 'stop', 'line', 'time']) if (isEmpty(input[field])) add(field, 'REQUIRED');

  let date;
  if (!isEmpty(input.date)) {
    const result = validateIsoIncidentDate(input.date);
    if (result.valid) date = result.date;
    else add('date', result.reason === 'out_of_range' ? 'DATE_OUT_OF_RANGE' : 'DATE_INVALID');
  }
  let time;
  if (!isEmpty(input.time)) {
    const result = parseDepartureTime(input.time);
    if (result.valid) time = result.time;
    else add('time', 'TIME_INVALID');
  }
  if (isEmpty(input.stop)) return { errors, date };

  const stop = await checkStop(input.stop.trim());
  if (!stop.ok) {
    add('stop', stop.code);
    return { errors, date };
  }
  const { station } = stop;
  if (isEmpty(input.line)) return { errors, date, station };

  const line = input.line.trim();
  const lineResult = await checkLineAtStop(line, station);
  if (!lineResult.ok) {
    add('line', lineResult.code);
    return { errors, date, station };
  }
  if (!date || !time) return { errors, date, station, line };

  const found = await findTripCandidates({ date, station, line, time });
  if (!found.ok) {
    add(TRIP_ERROR_FIELD[found.code], found.code);
    return { errors, date, station, line };
  }
  return { errors, date, station, line, found };
};

/**
 * Trips to choose from, one per direction, closest to the typed time first.
 * substitutedFrom: the date whose schedule was used instead of a missing one, or null.
 */
export const searchTrips = async (input) => {
  const { errors, found } = await checkTrip(input);
  if (errors.length) throw new PublicError('INVALID_FIELDS', 422, errors);
  return {
    trips: found.candidates.map((t) => ({
      directionId: t.direction_id,
      destination: routeEnds(t.route_long_name)?.to || t.trip_headsign || null,
      plannedDepartureAt: t.origin_departure_at,
    })),
    substitutedFrom: found.scheduleDate,
  };
};

// The trip the visitor saw, among those found now. A nightly import may have changed them.
const chooseTrip = (candidates, input) => {
  if (!input.plannedDepartureAt) {
    return candidates.length === 1 ? { trip: candidates[0] } : { code: 'DIRECTION_REQUIRED' };
  }
  const trip = candidates.find(
    (t) => t.direction_id === input.directionId && t.origin_departure_at.slice(0, 19) === input.plannedDepartureAt
  );
  return trip ? { trip } : { code: 'TRIP_CHANGED' };
};

/**
 * Checks everything, verifies the captcha, and stores the complaint.
 * Names, times and operator are read again from the schedule, never taken from the browser.
 * The captcha token works once, so it is spent only when every detail is right.
 * @returns {Promise<{ complaintId: number }>}
 * @throws {PublicError} 422 INVALID_FIELDS, 403 CAPTCHA_FAILED, 503 CAPTCHA_UNAVAILABLE, 409 DUPLICATE
 */
export const submitWebComplaint = async (input) => {
  // Hidden field: people do not see it
  if (!isEmpty(input.website)) throw new PublicError('CAPTCHA_FAILED', 403);

  const [tripCheck, reasons] = await Promise.all([checkTrip(input), getActiveReasons()]);
  const { errors, date, station, line, found } = tripCheck;
  const add = (field, code) => errors.push({ field, code });
  // Reads one field: missing -> REQUIRED, null from the reader -> the given code
  const read = (field, code, reader) => {
    if (isEmpty(input[field])) return add(field, 'REQUIRED');
    const value = reader(input[field]);
    if (value === null) add(field, code);
    return value;
  };

  let trip;
  if (found) {
    const chosen = chooseTrip(found.candidates, input);
    if (chosen.code) add('direction', chosen.code);
    trip = chosen.trip;
  }

  const reason = reasons.find((r) => r.code === input.reasonId);
  if (input.reasonId === undefined) add('reason', 'REQUIRED');
  else if (!reason) add('reason', 'REASON_INACTIVE');

  let arrivalAt;
  if (reason?.code === LATE_DEPARTURE_REASON_ID) {
    if (isEmpty(input.arrivalTime)) add('arrival', 'REQUIRED');
    else if (!parseDepartureTime(input.arrivalTime).valid) add('arrival', 'ARRIVAL_INVALID');
    else if (trip) {
      const result = checkArrival(trip, input.arrivalTime);
      if (result.ok) arrivalAt = result.arrival.at;
      else add('arrival', result.code);
    }
  }

  const tz = read('tz', 'INVALID_ID', (v) => validateIsraeliId(v).id ?? null);
  const firstName = read('firstName', 'NAME_INVALID', normalizeName);
  const lastName = read('lastName', 'NAME_INVALID', normalizeName);
  const phone = read('phone', 'PHONE_INVALID', normalizeContactPhone);
  const email = read('email', 'EMAIL_INVALID', normalizeEmail);

  if (errors.length) throw new PublicError('INVALID_FIELDS', 422, errors);

  const captcha = await verifyCaptcha(input.captchaToken);
  if (captcha === 'failed') throw new PublicError('CAPTCHA_FAILED', 403);
  if (captcha === 'unavailable') throw new PublicError('CAPTCHA_UNAVAILABLE', 503);

  const stops = await readTripStops(trip, station.code);
  const saved = await submitComplaint({
    ...buildComplaintRecord({ tz, date, station, line, trip, reasonId: reason.code, arrivalAt, stops }),
    channel: 'web',
    phone,
    firstName,
    lastName,
    email,
  });
  // The number of the stored complaint is not returned: the visitor is not verified
  if (saved.duplicate) throw new PublicError('DUPLICATE', 409);

  console.log(
    JSON.stringify({ ts: new Date().toISOString(), source: 'web', event: 'complaint_saved', complaintId: saved.complaintId })
  );
  // Neither is awaited: the visitor's answer does not wait for them, and they never reject
  publishComplaintCreated(saved.complaintId);
  sendComplaintReceipt(email, {
    complaintId: saved.complaintId,
    line,
    stopName: station.name,
    plannedDepartureAt: trip.origin_departure_at,
    reason: reason.description,
  });
  return { complaintId: saved.complaintId };
};
