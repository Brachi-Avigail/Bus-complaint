import * as authService from '../services/auth.service.js';
import { env } from '../config/env.js';
import { AUTH_COOKIE } from '../middlewares/requireAdmin.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// httpOnly: page scripts cannot read the token (no theft through XSS).
// SameSite=Strict: the browser does not send it from other sites (no CSRF).
// Secure in production: HTTPS only. Path /api: not sent with requests for page files.
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: env.NODE_ENV === 'production',
  path: '/api',
});

export const login = asyncHandler(async (req, res) => {
  const { token, expiresAt, username } = await authService.login(req.body.username, req.body.password);
  res.cookie(AUTH_COOKIE, token, { ...cookieOptions(), maxAge: authService.TOKEN_TTL_SECONDS * 1000 });
  // The token is in the body too, for API tools (Authorization: Bearer). The dashboard ignores it.
  res.status(200).json({ success: true, data: { username, expiresAt, token } });
});

export const logout = (req, res) => {
  res.clearCookie(AUTH_COOKIE, cookieOptions());
  res.status(204).send();
};

export const me = (req, res) => {
  res.status(200).json({
    success: true,
    data: { username: req.admin.username, expiresAt: new Date(req.admin.exp * 1000).toISOString() },
  });
};
