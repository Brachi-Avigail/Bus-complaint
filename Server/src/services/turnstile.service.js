import { env } from '../config/env.js';

// Cloudflare Turnstile: checks the token the browser got from the widget.
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5000;

/**
 * The visitor's IP address is not sent (it is optional there).
 * Without TURNSTILE_SECRET_KEY: 'ok' in development and tests, 'unavailable' in production.
 * @param {string} token
 * @returns {Promise<'ok' | 'failed' | 'unavailable'>} unavailable = no answer about the token
 */
export const verifyCaptcha = async (token) => {
  const secret = env.TURNSTILE_SECRET_KEY;
  if (!secret) return env.NODE_ENV === 'production' ? 'unavailable' : 'ok';
  if (!token) return 'failed';

  try {
    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const result = await res.json();
    if (result.success === true) return 'ok';
    const codes = result['error-codes'] ?? [];
    // Our secret is wrong, or their side failed: not the visitor's fault
    const ours = codes.some((c) => c.includes('secret') || c === 'internal-error');
    if (ours) console.error('[captcha] rejected by the provider:', codes.join(', '));
    return ours ? 'unavailable' : 'failed';
  } catch (err) {
    console.error('[captcha] no answer:', err?.name ?? 'Error');
    return 'unavailable';
  }
};
