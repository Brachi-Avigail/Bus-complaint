import { request } from './http.js';

/** @returns {Promise<{ username: string, expiresAt: string }>} 401 = wrong username or password */
export const login = (username, password) =>
  request('/api/auth/login', { method: 'POST', body: { username, password }, authEvent: false }).then(
    ({ username: name, expiresAt }) => ({ username: name, expiresAt }) // the token itself stays in the cookie
  );

export const logout = () => request('/api/auth/logout', { method: 'POST', authEvent: false });

/** Who is signed in (the cookie is httpOnly, so only the server can tell). 401 = nobody. */
export const me = ({ authEvent = true } = {}) => request('/api/auth/me', { authEvent });
