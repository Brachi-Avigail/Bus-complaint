import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';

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
