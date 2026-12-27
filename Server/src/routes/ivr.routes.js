import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as ivrController from '../controllers/ivr.controller.js';
import { ivrAuth } from '../middlewares/ivrAuth.js';
import { env } from '../config/env.js';
import { errorResponse } from '../services/ivr.service.js';
import { getCall } from '../services/callStateStore.js';
import { sendYemotResponse } from '../utils/yemotResponse.js';

// IVR webhook for Yemot HaMashiach (ext.ini: type=api), mounted at /api/ivr
const router = Router();

// All legitimate traffic comes from a few Yemot server IPs, so the limit is generous.
// Runs before auth to slow down token guessing.
const ivrLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.IVR_RATE_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).type('text/plain; charset=utf-8').send('too many requests');
  },
});

router.use(ivrLimiter, ivrAuth);
router.all('/', ivrController.handleCall);

// Same rule as the controller: a repeated parameter arrives as an array, the last one is the newest
const lastParam = (req, name) => {
  const value = req.body?.[name] ?? req.query?.[name];
  return Array.isArray(value) ? value[value.length - 1] : value;
};

// Errors must still produce a valid Yemot answer (message + hang up), never a raw 500.
// Logged: error name / message / code, the stack frames (file:line only) and the call's
// stage, to find the failing step. Never the request params or err.details: they may hold
// the caller's ID or phone.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  const callId = lastParam(req, 'ApiCallId');
  const stack = typeof err?.stack === 'string' ? err.stack.split('\n').slice(1, 6).map((l) => l.trim()) : [];
  console.error(
    '[ivr] error:',
    JSON.stringify({
      ts: new Date().toISOString(),
      callId: callId === undefined ? null : String(callId),
      stage: callId === undefined ? null : (getCall(String(callId))?.stage ?? null),
      name: err?.name ?? null,
      message: err?.message ?? String(err),
      code: err?.details?.code ?? err?.code ?? null,
      stack,
    })
  );
  sendYemotResponse(res, errorResponse());
});

export default router;
