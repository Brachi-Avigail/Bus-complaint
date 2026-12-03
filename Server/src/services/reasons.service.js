import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';

const TABLE = 'complaint_reasons';

// A change in the table (new reason, is_active = false) reaches callers within this time.
// The table changes rarely, and a database read takes about 0.4 seconds of silence on the phone.
export const REASONS_CACHE_TTL_MS = 60 * 1000;

let cached = null; // { reasons, expiresAt }
let pending = null; // read in progress, shared by calls that ask at the same moment

const readActiveReasons = async () => {
  const { data, error } = await supabase
    .from(TABLE)
    .select('reason_id, description')
    .eq('is_active', true)
    .order('reason_id', { ascending: true });

  if (error) throw new AppError(error.message || 'Database error', 500);
  return data.map((r) => ({ code: r.reason_id, description: r.description }));
};

/**
 * Complaint reasons still offered to callers (is_active = true), ordered by code.
 * Kept in memory for REASONS_CACHE_TTL_MS. A failed read is not kept: the next call tries again.
 * @returns {Promise<Array<{ code: number, description: string }>>}
 * @throws {AppError} 500 on database error
 */
export const getActiveReasons = async () => {
  if (cached && cached.expiresAt > Date.now()) return cached.reasons;
  if (pending) return pending;

  pending = readActiveReasons()
    .then((reasons) => {
      cached = { reasons, expiresAt: Date.now() + REASONS_CACHE_TTL_MS };
      return reasons;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
};

// Forget the kept list (tests, or after changing the table by hand)
export const clearReasonsCache = () => {
  cached = null;
};
