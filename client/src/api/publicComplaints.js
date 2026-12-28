import { request } from './http.js';

// Public complaint form: no login, so a 401 here never means "signed out"
const call = (path, options) => request(`/api/public${path}`, { authEvent: false, ...options });

/** { reasons: [{ code, description }], captchaSiteKey, emailReceipt, ivrPhone } */
export const fetchFormSettings = () => call('/form');

/** [{ code, name }] by stop number or part of the name */
export const searchStops = (q, signal) => call('/stops', { query: { q }, signal });

/** { code, name, lines: string[] } */
export const fetchStopLines = (code, signal) => call(`/stops/${code}/lines`, { signal });

/** { trips: [{ directionId, destination, plannedDepartureAt }], substitutedFrom } */
export const fetchTrips = (query, signal) => call('/trips', { query, signal });

/** { complaintId }. No answer in 20 seconds counts as a network error. */
export const sendComplaint = (body) =>
  call('/complaints', { method: 'POST', body, signal: AbortSignal.timeout(20_000) });
