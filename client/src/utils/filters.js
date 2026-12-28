import dayjs from 'dayjs';
import { digitsOnly, formatTime } from './format.js';

// Default problem-date range: the last 30 days (today included), like the IVR accepts
export const DEFAULT_RANGE_DAYS = 30;

// Fields typed character by character: sent after a pause (debounce), not on every key
export const TEXT_FILTERS = new Set(['customerId', 'customerPhone']);

export const ID_MAX_DIGITS = 9;
export const PHONE_MAX_DIGITS = 10;

/** Filters on entry and after "נקה סינון": only the problem-date range is set. */
export const defaultFilters = (today = dayjs()) => ({
  line: '',
  operator: '',
  departureTimeFrom: '',
  departureTimeTo: '',
  customerId: '',
  customerPhone: '',
  problemDateFrom: today.subtract(DEFAULT_RANGE_DAYS, 'day').format('YYYY-MM-DD'),
  problemDateTo: today.format('YYYY-MM-DD'),
  submittedFrom: '',
  submittedTo: '',
  reasonId: '',
  channel: '',
});

/** Number of filters that are not empty (for the "סינון" button on mobile). */
export const activeFilterCount = (f) => Object.values(f).filter((v) => v !== '' && v != null).length;

/** Filter state -> query parameters of GET /api/complaints (empty values left out). */
export const toQuery = (f = {}) => {
  const q = {
    line: f.line,
    operator: f.operator,
    departureTimeFrom: f.departureTimeFrom,
    departureTimeTo: f.departureTimeTo,
    customerId: digitsOnly(f.customerId).slice(0, ID_MAX_DIGITS),
    customerPhone: digitsOnly(f.customerPhone).slice(0, PHONE_MAX_DIGITS),
    problemDateFrom: f.problemDateFrom,
    problemDateTo: f.problemDateTo,
    submittedFrom: f.submittedFrom,
    submittedTo: f.submittedTo,
    reasonId: f.reasonId,
    channel: f.channel,
  };
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '' && v != null));
};

const inTimeRange = (time, from, to) => {
  if (!from && !to) return true;
  if (time === '—') return false;
  if (!from) return time <= to;
  if (!to) return time >= from;
  if (from <= to) return time >= from && time <= to;
  return time >= from || time <= to; // over midnight, e.g. 22:00 - 02:00
};

/**
 * Does a complaint row match the filters? Same rules as the server
 * (db/admin.sql, admin_search_complaints): used to decide whether a complaint that
 * arrived live belongs in the current table.
 */
export const matchesFilters = (row, f = {}) => {
  if (f.line && row.line !== f.line) return false;
  if (f.operator && row.operator !== f.operator) return false;
  if (!inTimeRange(formatTime(row.plannedDepartureAt), f.departureTimeFrom, f.departureTimeTo)) return false;

  const id = digitsOnly(f.customerId).slice(0, ID_MAX_DIGITS);
  if (id && !String(row.customerId ?? '').includes(id)) return false;

  const phone = digitsOnly(f.customerPhone).slice(0, PHONE_MAX_DIGITS);
  if (phone && !String(row.customerPhone ?? '').includes(phone) && !String(row.callerPhone ?? '').includes(phone)) {
    return false;
  }

  const incident = row.incidentDate ?? '';
  if (f.problemDateFrom && incident < f.problemDateFrom) return false;
  if (f.problemDateTo && incident > f.problemDateTo) return false;

  const submitted = (row.submittedAt ?? '').slice(0, 10);
  if (f.submittedFrom && submitted < f.submittedFrom) return false;
  if (f.submittedTo && submitted > f.submittedTo) return false;

  if (f.reasonId && Number(f.reasonId) !== row.reason?.id) return false;
  if (f.channel && row.channel !== f.channel) return false;
  return true;
};
