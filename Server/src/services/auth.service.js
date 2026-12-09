import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { supabase } from '../config/supabase.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const TABLE = 'admins';

// A login token is valid for 8 hours
export const TOKEN_TTL_SECONDS = 8 * 60 * 60;
export const BCRYPT_ROUNDS = 12;
const JWT_ALGORITHM = 'HS256';

// Compared against when the username does not exist, so a wrong username takes as long
// as a wrong password (no way to learn which usernames exist from the response time)
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_ROUNDS);

/**
 * Same form for storing and for comparing: trimmed, inner spaces collapsed, Unicode NFC.
 * Hebrew letters can arrive in different Unicode forms (with or without combined marks);
 * NFC makes them equal. 'אביגיל  ישראלי ' -> 'אביגיל ישראלי'.
 */
export const normalizeUsername = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ');

export const hashPassword = (password) => bcrypt.hash(String(password), BCRYPT_ROUNDS);

export const findAdminByUsername = async (username) => {
  const { data, error } = await supabase
    .from(TABLE)
    .select('id, username, password_hash')
    .eq('username', normalizeUsername(username))
    .maybeSingle();
  if (error) throw new AppError(error.message || 'Database error', 500);
  return data;
};

const signToken = (admin) => {
  const token = jwt.sign({ username: admin.username }, env.JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    subject: String(admin.id),
    expiresIn: TOKEN_TTL_SECONDS,
  });
  const { exp } = jwt.decode(token);
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
};

/**
 * Checks username + password.
 * @returns {Promise<{ token: string, expiresAt: string, username: string }>}
 * @throws {AppError} 401 with the same message for an unknown user and a wrong password
 */
export const login = async (username, password) => {
  const admin = await findAdminByUsername(username);
  const ok = await bcrypt.compare(String(password), admin?.password_hash ?? DUMMY_HASH);
  if (!admin || !ok) throw new AppError('Invalid username or password', 401);
  return { ...signToken(admin), username: admin.username };
};

/**
 * Verifies a login token.
 * @returns {{ id: number, username: string, exp: number }} exp in Unix seconds
 * @throws {AppError} 401 for a missing, expired or forged token
 */
export const verifyToken = (token) => {
  if (!token) throw new AppError('Unauthorized', 401);
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
    return { id: Number(payload.sub), username: payload.username, exp: payload.exp };
  } catch {
    throw new AppError('Unauthorized', 401);
  }
};
