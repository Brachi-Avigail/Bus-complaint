import { readFileSync } from 'node:fs';
import express, { Router } from 'express';
import helmet from 'helmet';

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
// Replaces the policy set by helmet() on every response: only the form page may load the
// Cloudflare Turnstile script and frame.
export const formPageHeaders = helmet.contentSecurityPolicy({
  directives: { scriptSrc: ["'self'", TURNSTILE_ORIGIN], frameSrc: [TURNSTILE_ORIGIN] },
});

const BASE_META = '<meta name="app-base" content="" />';

/**
 * The two built pages (client/dist):
 *   /              the public complaint form
 *   /<adminPath>   the dashboard and its client-side routes (e.g. /<adminPath>/login)
 * Every other address continues to the 404. The folder itself is not served (only /assets), so
 * /index.html does not reveal the dashboard.
 * @param {{ dist: string, adminPath?: string }} options dist ends with "/". No adminPath = no dashboard
 */
export const createPagesRouter = ({ dist, adminPath }) => {
  const router = Router();

  // Hashed file names under /assets never change: cache them for a year
  // fallthrough: false = a missing asset is a 404
  router.use(
    '/assets',
    express.static(`${dist}assets`, { immutable: true, maxAge: '1y', fallthrough: false })
  );

  router.get('/', formPageHeaders, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(`${dist}complaint.html`);
  });

  if (adminPath) {
    // The dashboard learns its address from this tag (client/src/App.jsx)
    const source = readFileSync(`${dist}index.html`, 'utf8');
    if (!source.includes(BASE_META)) throw new Error('client/dist/index.html has no app-base tag: build the client again');
    const html = source.replace(BASE_META, `<meta name="app-base" content="/${adminPath}" />`);
    // adminPath holds only letters, digits and hyphens (env.js)
    router.get(new RegExp(`^/${adminPath}(/|$)`, 'i'), (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.type('html').send(html);
    });
  }

  return router;
};
