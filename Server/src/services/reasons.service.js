import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';

const TABLE = 'complaint_reasons';

/**
 * Complaint reasons still offered to callers (is_active = true), ordered by code.
 * Read on every use (not cached), so changes in the table apply immediately.
 * @returns {Promise<Array<{ code: number, description: string }>>}
 * @throws {AppError} 500 on database error
 */
export const getActiveReasons = async () => {
  const { data, error } = await supabase
    .from(TABLE)
    .select('reason_id, description')
    .eq('is_active', true)
    .order('reason_id', { ascending: true });

  if (error) throw new AppError(error.message || 'Database error', 500);
  return data.map((r) => ({ code: r.reason_id, description: r.description }));
};
