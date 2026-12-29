import { readFileSync } from 'node:fs';
import express, { Router } from 'express';

const BASE_META = '<meta name="app-base" content="" />';

/**
 * The built dashboard (client/dist), at /<adminPath> with its client-side routes (e.g.
 * /<adminPath>/login). Every other address continues to the 404. The folder itself is not served
 * (only /assets), so /index.html does not reveal the dashboard.
 * No adminPath = the dashboard is at /, as before, so a missing variable locks nobody out.
 * @param {{ dist: string, adminPath?: string }} options dist ends with "/"
 */
export const createPagesRouter = ({ dist, adminPath }) => {
  const router = Router();

  // Hashed file names under /assets never change: cache them for a year
  // fallthrough: false = a missing asset is a 404
  router.use(
    '/assets',
    express.static(`${dist}assets`, { immutable: true, maxAge: '1y', fallthrough: false })
  );

  // The dashboard learns its address from this tag (client/src/App.jsx)
  const source = readFileSync(`${dist}index.html`, 'utf8');
  if (!source.includes(BASE_META)) throw new Error('client/dist/index.html has no app-base tag: build the client again');
  const html = adminPath
    ? source.replace(BASE_META, `<meta name="app-base" content="/${adminPath}" />`)
    : source;

  // adminPath holds only letters, digits and hyphens (env.js). API paths keep their 404
  const address = adminPath
    ? new RegExp(`^/${adminPath}(/|$)`, 'i')
    : /^\/(?!api(\/|$)|yemot(\/|$)|health(\/|$)).*/;
  router.get(address, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(html);
  });

  return router;
};
