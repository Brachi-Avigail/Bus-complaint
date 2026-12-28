import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';

// Read side of the admin dashboard. Everything goes through the Postgres functions in
// db/admin.sql, which read only complaints, users and complaint_reasons.

// Export returns at most this many rows (the dashboard says so when there are more)
export const EXPORT_MAX_ROWS = 50_000;
// Catch-up after a lost live connection: at most this many new complaints per request
export const SINCE_MAX_ROWS = 100;
// The reasons list changes rarely; kept in memory for a minute
const OPTIONS_CACHE_TTL_MS = 60 * 1000;

const dbError = (error) => new AppError(error.message || 'Database error', 500);

// API filter names -> function parameters
const toParams = (f = {}) => ({
  p_line: f.line ?? null,
  p_operator: f.operator ?? null,
  p_departure_from: f.departureTimeFrom ?? null,
  p_departure_to: f.departureTimeTo ?? null,
  p_customer_id: f.customerId ?? null,
  p_customer_phone: f.customerPhone ?? null,
  p_problem_from: f.problemDateFrom ?? null,
  p_problem_to: f.problemDateTo ?? null,
  p_submitted_from: f.submittedFrom ?? null,
  p_submitted_to: f.submittedTo ?? null,
  p_reason_id: f.reasonId ?? null,
  // Sent only when set: the dashboard then also works before db/admin.sql is updated
  ...(f.channel ? { p_channel: f.channel } : {}),
  p_sort: f.sortBy ?? 'submittedAt',
  p_dir: f.sortDir ?? 'desc',
});

const search = async (params) => {
  const { data, error } = await supabase.rpc('admin_search_complaints', params);
  if (error) throw dbError(error);
  return data;
};

let optionsCache = null; // { value, expiresAt }

/**
 * Lines and operators that appear in complaints, and all complaint reasons.
 * @returns {Promise<{ lines: string[], operators: string[], reasons: Array<{ id, description, isActive }> }>}
 */
export const getFilterOptions = async ({ fresh = false } = {}) => {
  if (!fresh && optionsCache && optionsCache.expiresAt > Date.now()) return optionsCache.value;
  const { data, error } = await supabase.rpc('admin_complaint_filter_options');
  if (error) throw dbError(error);
  optionsCache = { value: data, expiresAt: Date.now() + OPTIONS_CACHE_TTL_MS };
  return data;
};

// A new complaint may bring a new line or operator: the next read goes to the database
export const invalidateFilterOptions = () => {
  optionsCache = null;
};

// Count per reason for every reason in the table (0 when none matched), plus the total
const buildStats = (total, counts, reasons) => {
  const byId = new Map(counts.map((s) => [s.reasonId, s.count]));
  const byReason = reasons.map((r) => ({ reasonId: r.id, description: r.description, count: byId.get(r.id) ?? 0 }));
  // A reason id missing from the reasons list (should not happen: foreign key) still counts
  for (const s of counts) {
    if (!reasons.some((r) => r.id === s.reasonId)) {
      byReason.push({ reasonId: s.reasonId, description: String(s.reasonId), count: s.count });
    }
  }
  return { total, byReason };
};

/**
 * One page of filtered, sorted complaints, the total, and stats over all filtered rows.
 */
export const listComplaints = async (query) => {
  const { page, pageSize } = query;
  const [result, options] = await Promise.all([
    search({ ...toParams(query), p_limit: pageSize, p_offset: (page - 1) * pageSize }),
    getFilterOptions(),
  ]);
  return {
    rows: result.rows,
    total: result.total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(result.total / pageSize)),
    stats: buildStats(result.total, result.stats, options.reasons),
  };
};

/**
 * Every filtered complaint (up to EXPORT_MAX_ROWS), same sort, for the Excel export.
 */
export const exportComplaints = async (query) => {
  const result = await search({ ...toParams(query), p_limit: EXPORT_MAX_ROWS, p_offset: 0 });
  return { rows: result.rows, total: result.total, truncated: result.total > result.rows.length };
};

/**
 * One complaint in the table-row shape, or null.
 */
export const getComplaintRow = async (complaintId) => {
  const result = await search({ ...toParams(), p_complaint_id: complaintId, p_limit: 1, p_offset: 0 });
  return result.rows[0] ?? null;
};

/**
 * Complaints with id > afterId, oldest first (catch-up). Without afterId: no rows, only the
 * current largest id, so the dashboard knows where to start.
 * @returns {Promise<{ rows: object[], lastId: number }>}
 */
export const complaintsSince = async (afterId) => {
  if (afterId === undefined) {
    const { data, error } = await supabase
      .from('complaints')
      .select('complaint_id')
      .order('complaint_id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw dbError(error);
    return { rows: [], lastId: data?.complaint_id ?? 0 };
  }
  const result = await search({
    ...toParams({ sortBy: 'id', sortDir: 'asc' }),
    p_after_id: afterId,
    p_limit: SINCE_MAX_ROWS,
    p_offset: 0,
  });
  const lastId = result.rows.reduce((max, r) => Math.max(max, r.id), afterId);
  return { rows: result.rows, lastId };
};
