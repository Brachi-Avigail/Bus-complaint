import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import apiRoutes from './routes/index.js';
import yemotRoutes from './routes/yemot.routes.js';
import { notFound } from './middlewares/notFound.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { supabase } from './config/supabase.js';

// Built dashboard (client/dist, created by `npm run build` in client/). Served by this server
// in production, so the dashboard and the API share one origin (login cookie, live updates).
const CLIENT_DIST = fileURLToPath(new URL('../../client/dist/', import.meta.url));

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
// Replaces the policy set by helmet() on every response
export const formPageHeaders = helmet.contentSecurityPolicy({
  directives: { scriptSrc: ["'self'", TURNSTILE_ORIGIN], frameSrc: [TURNSTILE_ORIGIN] },
});

const app = express();

// Behind a proxy (ngrok, cloudflared, load balancer): trust X-Forwarded-For for req.ip
if (env.TRUST_PROXY) {
  const value = env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(value) ? Number(value) : value === 'true' ? true : value);
}

// Security & parsing
app.use(helmet());
// With a list of origins, the browser may send the login cookie (credentials).
// "*" never allows credentials: the dashboard must then be served from the same site (Vite proxy).
const corsOrigins = env.CORS_ORIGIN === '*' ? '*' : env.CORS_ORIGIN.split(',').map((o) => o.trim());
app.use(cors({ origin: corsOrigins, credentials: corsOrigins !== '*' }));
app.use(cookieParser());
app.use(express.json({ limit: '100kb' }));
// Yemot sends POST requests as application/x-www-form-urlencoded
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    data: { status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() },
  });
});

// Health check that also runs a tiny database query. An uptime monitor that calls it keeps both
// the server and the free Supabase project awake (Supabase pauses a free project after 7 idle days).
app.get('/health/db', async (req, res) => {
  let error;
  try {
    ({ error } = await supabase.from('complaints').select('complaint_id').limit(1));
  } catch (err) {
    error = err;
  }
  if (error) {
    console.error('Health check: database query failed:', error.message);
    return res.status(503).json({ success: false, message: 'Database unavailable' });
  }
  res.status(200).json({ success: true, data: { status: 'ok', database: 'ok' } });
});

// API routes
app.use('/api', apiRoutes);

// Yemot HaMashiach IVR webhook (plain-text responses, not JSON)
app.use('/yemot', yemotRoutes);

// Dashboard (only when client/dist exists, e.g. after the production build)
if (existsSync(CLIENT_DIST)) {
  // Hashed file names under /assets never change: cache them for a year
  // fallthrough: false = a missing asset is a 404, never index.html served as a script
  app.use(
    '/assets',
    express.static(`${CLIENT_DIST}assets`, { immutable: true, maxAge: '1y', fallthrough: false })
  );
  // Public complaint form. Before express.static, which would send it with the default policy:
  // only this page may load the Cloudflare Turnstile script and frame.
  app.get(['/complaint', '/complaint.html'], formPageHeaders, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(`${CLIENT_DIST}complaint.html`);
  });
  app.use(express.static(CLIENT_DIST, { index: false }));
  // Client-side routes (e.g. /dashboard after a refresh) get index.html; API paths keep their 404
  app.get(/^\/(?!api(\/|$)|yemot(\/|$)|health(\/|$)).*/, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(`${CLIENT_DIST}index.html`);
  });
}

// 404 + central error handling (must be last)
app.use(notFound);
app.use(errorHandler);

export default app;
