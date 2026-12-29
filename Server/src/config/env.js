import 'dotenv/config';
import { z } from 'zod';

// Treat empty values ("VAR=" in .env) as not set
const emptyToUndefined = (v) => (v === '' ? undefined : v);

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

// Schema for all environment variables the app depends on
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL'),
  SUPABASE_KEY: z.string().min(1, 'SUPABASE_KEY is required'),
  CORS_ORIGIN: z.string().default('*'),

  // Yemot HaMashiach IVR
  YEMOT_WELCOME_TEXT: z.string().min(1).default('שלום וברוכים הבאים למערכת תלונות אוטובוסים'),
  YEMOT_ERROR_TEXT: z.string().min(1).default('אירעה שגיאה אנא נסו שוב מאוחר יותר'),
  // Optional: if set, every Yemot request must include ?key=<value> (api_add_0=key=<value>)
  YEMOT_API_SECRET: z.string().optional(),

  // IVR (/api/ivr)
  // Shared secret sent by Yemot as ?token=<value> (ext.ini: api_add_0=token=<value>)
  IVR_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(16, 'IVR_SECRET must be at least 16 characters').optional()
  ),
  // Optional comma-separated list of allowed caller IPs (exact match)
  IVR_ALLOWED_IPS: z.preprocess(
    (v) => emptyToUndefined(v) ?? '',
    z.string().transform((v) => v.split(',').map((ip) => ip.trim()).filter(Boolean))
  ),
  // true = log full ID (development only), false = masked (******123)
  LOG_FULL_ID: z.preprocess(emptyToUndefined, booleanString),
  // Wrong ID attempts per call before hanging up. 0 = no limit (default)
  IVR_MAX_ATTEMPTS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).max(10).default(0)),
  // Requests per minute per IP on /api/ivr
  IVR_RATE_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(300)),
  // false = every IVR sentence is read by TTS, even when it has a recording (ivrRecordings.js)
  IVR_USE_RECORDINGS: z.preprocess(
    emptyToUndefined,
    z.enum(['true', 'false']).default('true').transform((v) => v === 'true')
  ),
  // Express "trust proxy" (needed behind ngrok / a load balancer for correct req.ip). e.g. 1, true
  TRUST_PROXY: z.preprocess(emptyToUndefined, z.string().optional()),

  // Address of the dashboard: /<ADMIN_PATH>. Hides the login page, does not replace the password.
  // Not set = the dashboard is not served
  ADMIN_PATH: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'ADMIN_PATH must be 8-64 English letters, digits or hyphens').optional()
  ),

  // Public complaint form (/ and /api/public). false = the form says it is closed
  PUBLIC_FORM_ENABLED: z.preprocess(emptyToUndefined, booleanString),
  // Cloudflare Turnstile keys. Without the secret, production rejects every web complaint
  TURNSTILE_SITE_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  TURNSTILE_SECRET_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  // Phone number of the IVR, shown in the form as the other way to file a complaint
  PUBLIC_IVR_PHONE: z.preprocess(emptyToUndefined, z.string().max(20).optional()),
  // Email receipt (Resend). Both are needed, otherwise no email is sent
  MAIL_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  MAIL_FROM: z.preprocess(emptyToUndefined, z.string().optional()),
  // Public GET requests per minute per IP, and complaints sent per 15 minutes per IP
  PUBLIC_RATE_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(120)),
  PUBLIC_SUBMIT_RATE_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(20)),

  // Admin dashboard: secret that signs the login tokens (JWT, HS256). Required except in tests.
  JWT_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(32, 'JWT_SECRET must be at least 32 characters').optional()
  ),
  // Failed logins per IP per 15 minutes on /api/auth/login
  LOGIN_RATE_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(10)),
});

const parsed = envSchema.safeParse(process.env);

// Fail fast: refuse to start if a variable is missing or invalid
if (!parsed.success) {
  console.error('Invalid environment variables:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

if (!parsed.data.JWT_SECRET) {
  if (parsed.data.NODE_ENV !== 'test') {
    console.error('Invalid environment variables:');
    console.error('  - JWT_SECRET: required (at least 32 characters), see .env.example');
    process.exit(1);
  }
  // Tests only: a fixed secret, never used outside NODE_ENV=test
  parsed.data.JWT_SECRET = 'test-only-jwt-secret-0123456789abcdef';
}

export const env = Object.freeze(parsed.data);

// IVR auth fails closed in production when nothing is configured (users API keeps working)
if (env.NODE_ENV === 'production' && !env.IVR_SECRET && env.IVR_ALLOWED_IPS.length === 0) {
  console.warn('IVR_SECRET / IVR_ALLOWED_IPS not set: /api/ivr will reject all requests');
}
if (env.NODE_ENV === 'production' && !env.ADMIN_PATH) {
  console.warn('ADMIN_PATH not set: the dashboard is not served');
}
if (env.PUBLIC_FORM_ENABLED && env.NODE_ENV === 'production' && !(env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY)) {
  console.warn('TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY not set: the public form cannot send complaints');
}
if (env.NODE_ENV === 'production' && env.LOG_FULL_ID) {
  console.warn('LOG_FULL_ID=true in production: full ID numbers will be written to logs');
}
