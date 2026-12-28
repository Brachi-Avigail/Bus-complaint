import { z } from 'zod';

// Shape and size only. Whether a value is right is decided in webComplaint.service.js, which
// reports every wrong or missing field together.
const text = (max) => z.string().max(max).optional();

export const stopSearchSchema = z.object({ q: z.string().trim().min(2).max(50) }).strict();

const tripFields = { date: text(10), stop: text(10), line: text(20), time: text(5) };

export const tripSearchSchema = z.object(tripFields).strict();

export const submitSchema = z
  .object({
    ...tripFields,
    // The trip the visitor chose, as returned by GET /api/public/trips
    directionId: z.number().int().nullable().optional(),
    plannedDepartureAt: text(19),
    reasonId: z.number().int().optional(),
    arrivalTime: text(5),
    tz: text(20),
    firstName: text(200),
    lastName: text(200),
    phone: text(30),
    email: text(300),
    captchaToken: text(2048),
    website: text(200), // honeypot
  })
  .strict();
