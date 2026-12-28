import { env } from '../config/env.js';
import { isEmailEnabled } from '../services/email.service.js';
import { getLinesAtStop } from '../services/lines.service.js';
import { getActiveReasons } from '../services/reasons.service.js';
import { getStopNameByCode, searchStops } from '../services/stops.service.js';
import { searchTrips, submitWebComplaint } from '../services/webComplaint.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Controllers handle req/res only; all data logic lives in the service layer

// Everything the form needs when it opens. Nothing here is secret.
export const form = asyncHandler(async (req, res) => {
  const reasons = await getActiveReasons();
  res.status(200).json({
    success: true,
    data: {
      reasons,
      captchaSiteKey: env.TURNSTILE_SITE_KEY ?? null,
      emailReceipt: isEmailEnabled(),
      ivrPhone: env.PUBLIC_IVR_PHONE ?? null,
    },
  });
});

export const stops = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await searchStops(req.query.q) });
});

export const stopLines = asyncHandler(async (req, res) => {
  const { code } = req.params;
  const [name, lines] = await Promise.all([getStopNameByCode(code), getLinesAtStop(code)]);
  res.status(200).json({ success: true, data: { code, name, lines } });
});

export const trips = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await searchTrips(req.query) });
});

export const submit = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await submitWebComplaint(req.body) });
});
