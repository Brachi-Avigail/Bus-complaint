// All server calls go through request(): one place for the base address, cookies and 401 handling.

const API_BASE = (import.meta.env?.VITE_API_URL ?? '').replace(/\/+$/, '');

export const apiUrl = (path) => `${API_BASE}${path}`;

export class ApiError extends Error {
  constructor(message, status, details, { code, retryAfter } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status; // 0 = no answer (network)
    this.details = details;
    this.code = code; // public routes only
    this.retryAfter = retryAfter; // seconds to wait after a 429
  }
}

// Listeners for "the server said 401": the login screen takes over
const unauthorizedListeners = new Set();
export const onUnauthorized = (listener) => {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
};

const toQueryString = (query) => {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
};

/**
 * @param {string} path      e.g. '/api/complaints'
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {object} [options.query]      query string values; empty ones are left out
 * @param {object} [options.body]       sent as JSON
 * @param {AbortSignal} [options.signal]
 * @param {boolean} [options.authEvent] false = a 401 does not sign the admin out (login form)
 * @returns {Promise<any>} the "data" of { success, data }, or null for 204
 */
export async function request(path, { method = 'GET', query, body, signal, authEvent = true } = {}) {
  let res;
  try {
    res = await fetch(apiUrl(path) + toQueryString(query), {
      method,
      signal,
      credentials: 'include', // the httpOnly login cookie
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Network error', 0);
  }

  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);

  if (!res.ok) {
    if (res.status === 401 && authEvent) unauthorizedListeners.forEach((l) => l());
    throw new ApiError(json?.message || `HTTP ${res.status}`, res.status, json?.errors, {
      code: json?.code,
      retryAfter: Number(res.headers.get('Retry-After')) || undefined,
    });
  }
  return json?.data ?? null;
}
