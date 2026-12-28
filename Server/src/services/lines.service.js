import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';
import { localToMs, msToLocal, shiftLocal } from './departureTime.js';

// A line rarely has more than a few routes (directions x alternatives) at one stop
const MAX_ROUTES_AT_STOP = 20;

const dbError = (error) => new AppError(error.message || 'Database error', 500);

/**
 * Routes of a line (route_short_name, e.g. '480') that stop at the stop with this
 * sign number (stop_code). Empty when the line does not stop there.
 * Path: gtfs_routes -> gtfs_patterns -> gtfs_pattern_stops -> gtfs_stops.
 * Any operator / direction / alternative of the line counts.
 * @param {string} lineNumber
 * @param {number} stopCode
 * @returns {Promise<Array<{ routeId: number, longName: string | null }>>}
 * @throws {AppError} 500 on database error
 */
export const getLineRoutesAtStop = async (lineNumber, stopCode) => {
  const { data, error } = await supabase
    .from('gtfs_routes')
    .select(
      'route_id, route_long_name, gtfs_patterns!inner(gtfs_pattern_stops!inner(gtfs_stops!inner(stop_code)))'
    )
    .eq('route_short_name', lineNumber)
    .eq('gtfs_patterns.gtfs_pattern_stops.gtfs_stops.stop_code', stopCode)
    .limit(MAX_ROUTES_AT_STOP);

  if (error) throw dbError(error);
  return data.map((r) => ({ routeId: r.route_id, longName: r.route_long_name ?? null }));
};

/**
 * Does a line stop at the stop with this sign number? See getLineRoutesAtStop.
 * @returns {Promise<boolean>}
 */
export const lineServesStop = async (lineNumber, stopCode) =>
  (await getLineRoutesAtStop(lineNumber, stopCode)).length > 0;

/**
 * Origin and destination of a route from its MOT route_long_name,
 * 'origin stop-city<->destination stop-city-<direction>#<alternative>'.
 * Returns { from, to } or null when the name is not in that format.
 */
export const routeEnds = (longName) => {
  const [from, rest] = String(longName ?? '').split('<->');
  if (!from || !rest) return null;
  // Drop the "-1#" / "-2#3" direction + alternative suffix
  const to = rest.replace(/-[^-]*#[^-]*$/, '');
  return { from: from.trim(), to: to.trim() };
};

/**
 * Planned trips of a line that stop at a stop and leave their origin between
 * `from` and `to` (local Israel time, 'YYYY-MM-DDTHH:MM:SS', inclusive).
 * Reads the planned-schedule history (hist_*), via gtfs_trips_by_origin_departure.
 * @returns {Promise<Array<{ trip_key, service_date, origin_departure_at, origin_departure_sec,
 *   direction_id, trip_headsign, agency_name, route_desc, route_long_name }>>}
 * @throws {AppError} 500 on database error
 */
export const findTripsByOriginDeparture = async ({ stopCode, line, from, to }) => {
  const { data, error } = await supabase.rpc('gtfs_trips_by_origin_departure', {
    p_stop_code: stopCode,
    p_line: line,
    p_from: from,
    p_to: to,
  });
  if (error) throw dbError(error);
  return data ?? [];
};

/**
 * Is the planned schedule of this date (YYYY-MM-DD) stored in the history?
 * Without it no trip can be found, so "no trip" would be wrong.
 * @returns {Promise<boolean>}
 * @throws {AppError} 500 on database error
 */
export const isScheduleDateCovered = async (date) => {
  const { data, error } = await supabase
    .from('hist_days')
    .select('service_date')
    .eq('service_date', date)
    .maybeSingle();
  if (error) throw dbError(error);
  return Boolean(data);
};

// How far a substitute schedule date may be from the incident date, in weeks each way
export const SUBSTITUTE_MAX_WEEKS = 5;

/**
 * Substitute for a date missing from the history: the nearest date on the same weekday
 * (7, 14, ... days before or after, up to SUBSTITUTE_MAX_WEEKS weeks) that is in hist_days.
 * On a tie the earlier date wins. Holidays are not taken into account.
 * @param {string} date 'YYYY-MM-DD'
 * @returns {Promise<string | null>} 'YYYY-MM-DD', or null when no such date is stored
 * @throws {AppError} 500 on database error
 */
export const findSameWeekdayScheduleDate = async (date) => {
  const candidates = [];
  for (let week = 1; week <= SUBSTITUTE_MAX_WEEKS; week++) {
    candidates.push(shiftLocal(`${date}T00:00:00`, -7 * week).slice(0, 10));
    candidates.push(shiftLocal(`${date}T00:00:00`, 7 * week).slice(0, 10));
  }
  const { data, error } = await supabase
    .from('hist_days')
    .select('service_date')
    .in('service_date', candidates);
  if (error) throw dbError(error);

  const covered = new Set((data ?? []).map((r) => String(r.service_date).slice(0, 10)));
  return candidates.find((d) => covered.has(d)) ?? null;
};

// pickup_type 1 = no pickup (passengers cannot board there, e.g. the last stop)
const NO_PICKUP = 1;

const stopOf = (row) => ({ code: row.stop_code, name: row.stop_name });

/**
 * Stops of a planned trip needed for a complaint, from the history (hist_stop_trips):
 * the origin (stop_sequence 1), the destination (last stop) and the planned time at the
 * caller's stop. Reads only those rows (about 3), not the whole trip.
 * A stop can appear twice in a trip (circular lines): the first time the trip reaches it
 * where passengers may board is used (the last stop has no pickup).
 * Offsets in the history come from GTFS departure times; MOT arrival = departure.
 * @param {{ tripKey: number, serviceDate: string, stopCode: number }} trip  serviceDate 'YYYY-MM-DD'
 * @returns {Promise<{ origin: { code, name }, destination: { code, name }, plannedAtStop: string }>}
 *   plannedAtStop: local Israel time 'YYYY-MM-DDTHH:MM:SS'
 * @throws {AppError} 500 on database error, or when a stop (or its stop_code) is missing
 */
export const getTripStopsForComplaint = async ({ tripKey, serviceDate, stopCode }) => {
  const code = Number(stopCode);
  if (!Number.isInteger(code)) throw new AppError('Invalid stop code', 500);

  const { data, error } = await supabase
    .from('hist_stop_trips')
    .select('stop_sequence, stop_code, stop_name, departure_sec, pickup_type, is_last_stop')
    .eq('trip_key', tripKey)
    .eq('service_date', serviceDate)
    .or(`stop_sequence.eq.1,is_last_stop.is.true,stop_code.eq.${code}`)
    .order('stop_sequence', { ascending: true });
  if (error) throw dbError(error);

  const rows = data ?? [];
  const origin = rows.find((r) => r.stop_sequence === 1);
  const destination = rows.find((r) => r.is_last_stop);
  const atStop = rows.filter((r) => r.stop_code === code);
  const boarding = atStop.find((r) => r.pickup_type !== NO_PICKUP) ?? atStop[0];

  if (!origin?.stop_code || !destination?.stop_code || !boarding) {
    throw new AppError('Trip stops not found in the schedule history', 500);
  }

  return {
    origin: stopOf(origin),
    destination: stopOf(destination),
    plannedAtStop: msToLocal(localToMs(`${serviceDate}T00:00:00`) + boarding.departure_sec * 1000),
  };
};

/**
 * Numbers of the lines that stop at the stop, in the current schedule, in numeric order.
 * A stop_code can appear on several rows (platforms); the lines of all of them count.
 * @param {number} stopCode
 * @returns {Promise<string[]>} e.g. ['59', '480', '480א']
 */
export const getLinesAtStop = async (stopCode) => {
  const { data, error } = await supabase
    .from('gtfs_stops')
    .select('gtfs_pattern_stops(gtfs_patterns(gtfs_routes(route_short_name)))')
    .eq('stop_code', stopCode);
  if (error) throw dbError(error);
  const lines = new Set();
  for (const stop of data ?? []) {
    for (const ps of stop.gtfs_pattern_stops) {
      const line = ps.gtfs_patterns?.gtfs_routes?.route_short_name;
      if (line) lines.add(line);
    }
  }
  return [...lines].sort((a, b) => a.localeCompare(b, 'he', { numeric: true }));
};
