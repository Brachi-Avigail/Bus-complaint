import { apiUrl, request } from './http.js';
import { toQuery } from '../utils/filters.js';

/** One page + total + stats. */
export const fetchComplaints = ({ filters, sort, page, pageSize, signal }) =>
  request('/api/complaints', { query: { ...toQuery(filters), ...sort, page, pageSize }, signal });

/** Every filtered complaint (no paging), for the Excel export. */
export const fetchAllComplaints = ({ filters, sort }) =>
  request('/api/complaints/export', { query: { ...toQuery(filters), ...sort } });

/** Lines, operators and reasons for the filter lists. */
export const fetchFilterOptions = () => request('/api/complaints/filters');

/** New complaints after afterId (oldest first); without afterId only the current last id. */
export const fetchComplaintsSince = (afterId) =>
  request('/api/complaints/since', { query: { afterId } });

/** Address of the live updates stream (Server-Sent Events, authenticated by the cookie). */
export const complaintsStreamUrl = () => apiUrl('/api/complaints/stream');
