import { verifyToken } from '../services/auth.service.js';

// Name of the httpOnly cookie that carries the login token (set by POST /api/auth/login)
export const AUTH_COOKIE = 'admin_token';

// Token from the cookie (the dashboard) or from "Authorization: Bearer <token>" (curl, tools)
const readToken = (req) => {
  const header = req.get('authorization') ?? '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return req.cookies?.[AUTH_COOKIE];
};

/**
 * Lets the request through only with a valid admin token; otherwise 401.
 * Sets req.admin = { id, username, exp }.
 */
export const requireAdmin = (req, res, next) => {
  try {
    req.admin = verifyToken(readToken(req));
    next();
  } catch (err) {
    next(err);
  }
};
