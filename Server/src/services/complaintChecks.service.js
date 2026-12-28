// Rules of a bus complaint, shared by every channel that files one (IVR, public web form).
// Values in, result out: no call state, no messages and no logs here. Each channel turns the
// error codes into its own answer.
//
// Every check returns { ok: true, ...result } or { ok: false, code, ...details }.
// A database failure throws (AppError 500): it is not an answer about the value.

import { getStopNameByCode } from './stops.service.js';
import {
  getLineRoutesAtStop,
  routeEnds,
  findTripsByOriginDeparture,
  isScheduleDateCovered,
  findSameWeekdayScheduleDate,
  getTripStopsForComplaint,
} from './lines.service.js';
import {
  parseDepartureTime,
  departureWindow,
  closestTripPerDirection,
  arrivalDateTime,
  shiftLocal,
  daysBetween,
} from './departureTime.js';
import { stopCodeParamsSchema } from '../schemas/stop.schema.js';

// complaint_reasons.reason_id of "late departure" ('יציאה מאוחרת'). Same code as the
// complaints_arrival_times_by_reason constraint in db/complaints.sql.
export const LATE_DEPARTURE_REASON_ID = 2;

export const CHECK_ERRORS = Object.freeze({
  STOP_INVALID: 'STOP_INVALID', // not a stop number
  STOP_NOT_FOUND: 'STOP_NOT_FOUND',
  LINE_NOT_AT_STOP: 'LINE_NOT_AT_STOP',
  TIME_IN_FUTURE: 'TIME_IN_FUTURE',
  NO_TRIP: 'NO_TRIP',
  SCHEDULE_UNAVAILABLE: 'SCHEDULE_UNAVAILABLE',
  ARRIVAL_INVALID: 'ARRIVAL_INVALID',
  ARRIVAL_IN_FUTURE: 'ARRIVAL_IN_FUTURE',
});

const fail = (code, details = {}) => ({ ok: false, code, ...details });

/**
 * Stop number as shown on the stop sign: 1-5 digits, not 0 (same rules as GET /api/stops/:code),
 * and known in the schedule.
 * @param {string} rawCode
 * @returns {Promise<{ ok: true, station: { code: number, name: string } } | { ok: false, code: string }>}
 */
export const checkStop = async (rawCode) => {
  const parsed = stopCodeParamsSchema.safeParse({ code: rawCode });
  if (!parsed.success) return fail(CHECK_ERRORS.STOP_INVALID);

  const stopCode = parsed.data.code;
  try {
    return { ok: true, station: { code: stopCode, name: await getStopNameByCode(stopCode) } };
  } catch (err) {
    if (err.statusCode !== 404) throw err;
    return fail(CHECK_ERRORS.STOP_NOT_FOUND, { stopCode });
  }
};

/**
 * The line must stop at the station.
 * lineEnds: origin / destination of the line there ({ from, to }), or null when its routes at
 * the station do not share one pair (several directions).
 */
export const checkLineAtStop = async (line, station) => {
  const routes = await getLineRoutesAtStop(line, station.code);
  if (routes.length === 0) return fail(CHECK_ERRORS.LINE_NOT_AT_STOP);
  const ends = [...new Set(routes.map((r) => JSON.stringify(routeEnds(r.longName))))];
  return { ok: true, lineEnds: ends.length === 1 ? JSON.parse(ends[0]) : null };
};

/**
 * Planned trips of the line that stop at the station and left their origin at the time
 * (+/- TIME_TOLERANCE_MIN) on the date: the closest one per direction, closest first.
 *
 * Date missing from the history: the planned schedule of the nearest stored date on the same
 * weekday is used, with its trip times moved back to the date. Such trips carry schedule_date
 * and schedule_shift_days.
 *
 * at: the moment asked for. scheduleDate: the substitute date, or null. tripsFound: before one
 * per direction is kept.
 * Errors: TIME_IN_FUTURE; NO_TRIP (the schedule is known, no such trip); SCHEDULE_UNAVAILABLE
 * (no schedule for the date and no substitute: another time cannot help).
 * @param {{ date: string, station: { code: number }, line: string, time: string }} values
 *   date 'YYYY-MM-DD', time 'HH:MM'
 */
export const findTripCandidates = async ({ date, station, line, time }) => {
  const searchWindow = departureWindow(date, time);
  const { at } = searchWindow;
  if (searchWindow.inFuture) return fail(CHECK_ERRORS.TIME_IN_FUTURE, { at });

  const search = (shiftDays = 0) =>
    findTripsByOriginDeparture({
      stopCode: station.code,
      line,
      from: shiftLocal(searchWindow.from, -shiftDays),
      to: shiftLocal(searchWindow.to, -shiftDays),
    });

  let trips = await search();
  let scheduleDate = null;

  if (trips.length === 0) {
    const covered = await isScheduleDateCovered(date);
    scheduleDate = covered ? null : await findSameWeekdayScheduleDate(date);
    if (!covered && !scheduleDate) return fail(CHECK_ERRORS.SCHEDULE_UNAVAILABLE, { at });

    if (scheduleDate) {
      const shiftDays = daysBetween(scheduleDate, date);
      trips = (await search(shiftDays)).map((t) => ({
        ...t,
        origin_departure_at: shiftLocal(t.origin_departure_at, shiftDays),
        schedule_date: scheduleDate,
        schedule_shift_days: shiftDays,
      }));
    }
    if (trips.length === 0) return fail(CHECK_ERRORS.NO_TRIP, { at, scheduleDate });
  }

  return {
    ok: true,
    at,
    scheduleDate,
    tripsFound: trips.length,
    candidates: closestTripPerDirection(trips, at),
  };
};

/**
 * Actual arrival time at the station (late departure only): format and "not in the future".
 * No schedule lookup.
 * @returns {{ ok: true, arrival: { time: string, at: string } } | { ok: false, code: string }}
 */
export const checkArrival = (trip, rawTime) => {
  const parsed = parseDepartureTime(rawTime);
  if (!parsed.valid) return fail(CHECK_ERRORS.ARRIVAL_INVALID, { reason: parsed.reason });
  const { at, inFuture } = arrivalDateTime(trip.origin_departure_at, parsed.time);
  if (inFuture) return fail(CHECK_ERRORS.ARRIVAL_IN_FUTURE, { at });
  return { ok: true, arrival: { time: parsed.time, at } };
};

/**
 * Origin, destination and planned time at the stop, from the history. A trip taken from a
 * substitute date (same weekday) is read on that date; its planned time at the stop is moved
 * back to the incident date.
 */
export const readTripStops = async (trip, stopCode) => {
  const stops = await getTripStopsForComplaint({
    tripKey: trip.trip_key,
    serviceDate: trip.service_date,
    stopCode,
  });
  const shiftDays = trip.schedule_shift_days ?? 0;
  return shiftDays ? { ...stops, plannedAtStop: shiftLocal(stops.plannedAtStop, shiftDays) } : stops;
};

/**
 * The part of the stored complaint that is the same in every channel. The channel adds who
 * filed it and how (phone, call id, source, ...). Arrival times only for a late departure.
 * @param {{ tz: string, date: string, station: { code, name }, line: string, trip: object,
 *   reasonId: number, arrivalAt?: string, stops: { origin, destination, plannedAtStop } }} values
 */
export const buildComplaintRecord = ({ tz, date, station, line, trip, reasonId, arrivalAt, stops }) => {
  const isLate = reasonId === LATE_DEPARTURE_REASON_ID;
  return {
    tz,
    incidentDate: date,
    lineNumber: line,
    waitingStop: station,
    originStop: stops.origin,
    destinationStop: stops.destination,
    reasonId,
    agencyName: trip.agency_name,
    plannedDepartureAt: trip.origin_departure_at,
    routeDesc: trip.route_desc,
    histTripKey: trip.trip_key,
    plannedArrivalAt: isLate ? stops.plannedAtStop : null,
    actualArrivalAt: isLate ? arrivalAt : null,
  };
};
