import { Router } from 'express';
import { env } from '../config/env.js';
import * as publicController from '../controllers/public.controller.js';
import { publicReadLimiter, publicSubmitLimiter } from '../middlewares/publicLimiter.js';
import { validate } from '../middlewares/validate.js';
import { stopSearchSchema, submitSchema, tripSearchSchema } from '../schemas/publicComplaint.schema.js';
import { stopCodeParamsSchema } from '../schemas/stop.schema.js';
import { PublicError } from '../services/webComplaint.service.js';

// Public complaint form (/complaint), mounted at /api/public. No login.
const router = Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next(env.PUBLIC_FORM_ENABLED ? undefined : new PublicError('FORM_DISABLED', 503));
});

router.get('/form', publicReadLimiter, publicController.form);
router.get('/stops', publicReadLimiter, validate(stopSearchSchema, 'query'), publicController.stops);
router.get('/stops/:code/lines', publicReadLimiter, validate(stopCodeParamsSchema, 'params'), publicController.stopLines);
router.get('/trips', publicReadLimiter, validate(tripSearchSchema, 'query'), publicController.trips);
router.post('/complaints', publicSubmitLimiter, validate(submitSchema), publicController.submit);

// Own error handler: the central one prints the whole error object. Logged here: which fields
// were wrong and why, never their values (ID, name, phone, email).
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  const status = err?.statusCode ?? 500;
  const code = err?.code && err instanceof PublicError ? err.code : status === 404 ? 'STOP_NOT_FOUND'
    : status < 500 ? 'BAD_REQUEST' : 'SERVER_ERROR';
  const entry = { ts: new Date().toISOString(), source: 'web', event: 'request_failed', route: `${req.method} ${req.route?.path ?? ''}`, status, code };
  if (err?.errors) entry.errors = err.errors;
  if (status >= 500 && !(err instanceof PublicError)) {
    entry.name = err?.name;
    entry.message = err?.message;
    entry.stack = String(err?.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 5).map((l) => l.trim());
    console.error(JSON.stringify(entry));
  } else if (err instanceof PublicError && code !== 'FORM_DISABLED') {
    console.log(JSON.stringify(entry));
  }
  const body = { success: false, message: code, code };
  if (err instanceof PublicError && err.errors) body.errors = err.errors;
  res.status(status).json(body);
});

export default router;
