import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as authApi from '../api/auth.js';
import { onUnauthorized } from '../api/http.js';

export const SESSION_EXPIRED_MESSAGE = 'פג תוקף ההתחברות, יש להתחבר מחדש';

const AuthContext = createContext(null);

// setTimeout accepts at most ~24.8 days
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Sign-in state. The token itself is in an httpOnly cookie that page scripts cannot read;
 * this context keeps only the username and the expiry time from the server.
 *   status: 'checking' (asking the server on load) | 'in' | 'out'
 *   notice: message for the login screen (e.g. the session expired)
 */
export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'checking', user: null, notice: '' });
  const statusRef = useRef(state.status);
  statusRef.current = state.status;

  const signOut = useCallback(async (notice = '') => {
    setState({ status: 'out', user: null, notice });
    try {
      await authApi.logout(); // clears the cookie
    } catch {
      // The cookie expires by itself; nothing else to do
    }
  }, []);

  // On load: is there a valid cookie?
  useEffect(() => {
    let cancelled = false;
    authApi
      .me({ authEvent: false })
      .then((user) => !cancelled && setState({ status: 'in', user, notice: '' }))
      .catch(() => !cancelled && setState({ status: 'out', user: null, notice: '' }));
    return () => {
      cancelled = true;
    };
  }, []);

  // Any 401 from the server while signed in -> back to the login screen
  useEffect(
    () =>
      onUnauthorized(() => {
        if (statusRef.current === 'in') signOut(SESSION_EXPIRED_MESSAGE);
      }),
    [signOut]
  );

  // Sign out when the token expires (8 hours after login)
  const expiresAt = state.user?.expiresAt;
  useEffect(() => {
    if (state.status !== 'in' || !expiresAt) return undefined;
    const ms = new Date(expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => signOut(SESSION_EXPIRED_MESSAGE), Math.max(0, Math.min(ms, MAX_TIMEOUT_MS)));
    return () => clearTimeout(timer);
  }, [state.status, expiresAt, signOut]);

  const login = useCallback(async (username, password) => {
    const user = await authApi.login(username, password);
    setState({ status: 'in', user, notice: '' });
  }, []);

  const value = useMemo(
    () => ({ ...state, login, logout: () => signOut('') }),
    [state, login, signOut]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
};
