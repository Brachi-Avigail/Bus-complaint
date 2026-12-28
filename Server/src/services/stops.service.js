import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';

const TABLE = 'gtfs_stops';
export const STOP_SEARCH_LIMIT = 20;
// Rows read before duplicates are removed and the best matches picked
const STOP_SEARCH_ROWS = 300;

/**
 * Returns the name of a stop by the number shown on the stop sign (GTFS stop_code).
 * A stop_code can appear on several rows (platforms of one terminal); they all
 * share the same name, so the first row is enough.
 * @param {number} stopCode
 * @returns {Promise<string>}
 * @throws {AppError} 404 if no stop has this code
 */
export const getStopNameByCode = async (stopCode) => {
  const { data, error } = await supabase
    .from(TABLE)
    .select('stop_name')
    .eq('stop_code', stopCode)
    .limit(1)
    .maybeSingle();

  if (error) throw new AppError(error.message || 'Database error', 500);
  if (!data) throw new AppError('Stop not found', 404);
  return data.stop_name;
};

/**
 * Stops by number (digits: an exact stop_code) or by part of the name. One row per stop_code.
 * Names that start with the text come first, then names with a word that starts with it.
 * @param {string} text
 * @returns {Promise<Array<{ code: number, name: string }>>} up to STOP_SEARCH_LIMIT
 */
export const searchStops = async (text) => {
  const q = text.trim().replace(/\s+/g, ' ');
  let query = supabase.from(TABLE).select('stop_code, stop_name').not('stop_code', 'is', null);
  if (/^\d+$/.test(q)) {
    if (q.length > 5) return [];
    query = query.eq('stop_code', Number(q)).limit(1);
  } else {
    // % _ \ are special in LIKE, and * is PostgREST's own wildcard
    const pattern = q.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '');
    if (!pattern) return [];
    query = query.ilike('stop_name', `%${pattern}%`).order('stop_name').order('stop_code').limit(STOP_SEARCH_ROWS);
  }
  const { data, error } = await query;
  if (error) throw new AppError(error.message || 'Database error', 500);

  const byCode = new Map(data.map((r) => [r.stop_code, { code: r.stop_code, name: r.stop_name }]));
  const rank = ({ name }) => {
    const at = name.indexOf(q);
    if (at === 0) return 0;
    return at > 0 && /[\s/(\-.]/.test(name[at - 1]) ? 1 : 2;
  };
  return [...byCode.values()].sort((a, b) => rank(a) - rank(b)).slice(0, STOP_SEARCH_LIMIT);
};
