import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

// Limits per IP address for the routes that need no login. Kept in memory (one server).
const limiter = (windowMs, limit) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false, // Retry-After is still sent with a 429
    handler: (req, res) => {
      res.status(429).json({ success: false, message: 'Too many requests', code: 'RATE_LIMITED' });
    },
  });

// Shared by every public GET
export const publicReadLimiter = limiter(60 * 1000, env.PUBLIC_RATE_LIMIT);
export const publicSubmitLimiter = limiter(15 * 60 * 1000, env.PUBLIC_SUBMIT_RATE_LIMIT);
