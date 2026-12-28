import { z } from 'zod';

// Query string values: empty ("line=") means "no filter"
const optional = (schema) =>
  z.preprocess((v) => (v === '' || v === undefined ? undefined : v), schema.optional());

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Invalid date');

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:mm');

// Digits only: '050-1234567' -> '0501234567'. Partial values are allowed (contains-match).
const digits = (max) =>
  z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length > 0 && v.length <= max, `Must contain 1-${max} digits`);

// Keys accepted by sortBy (the same keys as the dashboard table columns)
export const SORT_KEYS = [
  'customerId',
  'customerPhone',
  'callerPhone',
  'submittedAt',
  'incidentDate',
  'waitingStop',
  'line',
  'operator',
  'originStop',
  'destinationStop',
  'departureTime',
  'reason',
  'arrivalTime',
  'channel',
];
export const PAGE_SIZES = [10, 20, 50];

const filterShape = {
  line: optional(z.string().trim().max(20)),
  operator: optional(z.string().trim().max(200)),
  departureTimeFrom: optional(timeOfDay),
  departureTimeTo: optional(timeOfDay),
  customerId: optional(digits(9)),
  customerPhone: optional(digits(10)),
  problemDateFrom: optional(isoDate),
  problemDateTo: optional(isoDate),
  submittedFrom: optional(isoDate),
  submittedTo: optional(isoDate),
  reasonId: optional(z.coerce.number().int().min(1).max(32767)),
  channel: optional(z.enum(['ivr', 'web'])),
  sortBy: optional(z.enum(SORT_KEYS)).transform((v) => v ?? 'submittedAt'),
  sortDir: optional(z.enum(['asc', 'desc'])).transform((v) => v ?? 'desc'),
};

// GET /api/complaints
export const listQuerySchema = z
  .object({
    ...filterShape,
    page: optional(z.coerce.number().int().min(1).max(1_000_000)).transform((v) => v ?? 1),
    pageSize: optional(
      z.coerce.number().refine((n) => PAGE_SIZES.includes(n), 'pageSize must be 10, 20 or 50')
    ).transform((v) => v ?? 20),
  })
  .strict();

// GET /api/complaints/export: same filters and sort, no paging
export const exportQuerySchema = z.object(filterShape).strict();

// GET /api/complaints/since
export const sinceQuerySchema = z
  .object({ afterId: optional(z.coerce.number().int().min(0)) })
  .strict();
