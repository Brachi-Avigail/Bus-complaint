// State of the complaint form: pure functions, no React and no requests.
// The rules of ID, date, time and contact details are the server's own files.
import { validateIsraeliId } from '../../../Server/src/services/idValidator.js';
import {
  MAX_DAYS_BACK,
  todayInIsrael,
  validateIsoIncidentDate,
} from '../../../Server/src/services/dateValidator.js';
import { departureWindow, parseDepartureTime, shiftLocal } from '../../../Server/src/services/departureTime.js';
import {
  normalizeContactPhone,
  normalizeEmail,
  normalizeName,
} from '../../../Server/src/services/contactValidator.js';

export const LATE_REASON = 2; // complaint_reasons: 'יציאה מאוחרת'

// Order of the fields on the page: the error list follows it
export const FIELDS = [
  'date', 'stop', 'line', 'time', 'direction', 'reason', 'arrival', 'tz', 'firstName', 'lastName', 'phone', 'email',
];
const TRIP_FIELDS = new Set(['date', 'stop', 'line', 'time']);
// Errors about these four values together: no longer known once one of them changes
const TRIP_CODES = new Set([
  'NO_TRIP', 'TIME_IN_FUTURE', 'SCHEDULE_UNAVAILABLE', 'LINE_NOT_AT_STOP', 'DIRECTION_REQUIRED', 'TRIP_CHANGED',
]);

/** contact: details saved in this browser (savedContact.js), or null. */
export const emptyForm = (contact = null) => ({
  values: {
    date: '', stopText: '', stop: null, line: '', time: '', reason: '', arrival: '',
    tz: '', firstName: '', lastName: '', phone: '', email: '', website: '', ...contact,
  },
  lines: null, // lines of the chosen stop; null = not loaded
  trips: null, // trips found for date + stop + line + time; null = not looked up
  trip: null, // the chosen one
  substitutedFrom: null,
  errors: {}, // { [field]: code }
});

/** ' 048 ' -> '48', '480 א' -> '480א': the way line numbers are written in the schedule. */
export const normalizeLine = (raw) => String(raw ?? '').replace(/\s+/g, '').replace(/^0+(?=\d)/, '');

const lineIsWrong = ({ values: v, lines }) => Boolean(v.line && lines && !lines.includes(normalizeLine(v.line)));

const without = (errors, ...fields) =>
  Object.fromEntries(Object.entries(errors).filter(([field]) => !fields.includes(field)));

const clearTrip = { trips: null, substitutedFrom: null };

/**
 * One value typed or chosen. Only what depends on it is cleared:
 *   date, stop, line, time -> the found trips (the chosen direction is offered again)
 *   stop                   -> also the list of lines (the typed line stays, and is checked again)
 *   reason                 -> the arrival time, unless it is still a late departure
 */
export const change = (state, field, value) => {
  const next = { ...state, values: { ...state.values, [field]: value }, errors: without(state.errors, field) };
  if (field === 'reason' && Number(value) !== LATE_REASON) {
    next.values.arrival = '';
    next.errors = without(next.errors, 'arrival');
  }
  if (!TRIP_FIELDS.has(field)) return next;
  const errors = Object.fromEntries(Object.entries(next.errors).filter(([, code]) => !TRIP_CODES.has(code)));
  return { ...next, ...clearTrip, errors, ...(field === 'stop' ? { lines: null } : {}) };
};

/** Typing in the stop field: the chosen stop no longer matches the text. */
export const typeStop = (state, text) => {
  const next = change(state, 'stop', null);
  return { ...next, values: { ...next.values, stopText: text } };
};

export const chooseStop = (state, stop) => {
  const next = change(state, 'stop', stop);
  return { ...next, values: { ...next.values, stopText: stop.name ? `${stop.code} – ${stop.name}` : String(stop.code) } };
};

/** Lines arrived. The typed line is never changed: see checkLine. */
export const setLines = (state, { code, name, lines }) => {
  if (state.values.stop?.code !== code) return state;
  const values = { ...state.values, stop: { code, name }, stopText: `${code} – ${name}` };
  return { ...state, values, lines };
};

/** Marks a line that does not stop at the stop. Without the list of lines nothing is known yet. */
export const checkLine = (state) =>
  lineIsWrong(state) ? { ...state, errors: { ...state.errors, line: 'LINE_NOT_AT_STOP' } } : state;

/** Trips arrived. One trip is chosen at once; the direction chosen before is kept if possible. */
export const setTrips = (state, { trips, substitutedFrom }) => ({
  ...state,
  trips,
  substitutedFrom,
  trip: trips.length === 1 ? trips[0] : (trips.find((t) => t.directionId === state.trip?.directionId) ?? null),
  errors: without(state.errors, 'direction'),
});

export const chooseTrip = (state, trip) => ({ ...state, trip, errors: without(state.errors, 'direction') });

/** Errors from the server: [{ field, code }]. A trip that is no longer valid is dropped. */
export const setServerErrors = (state, list) => {
  const errors = Object.fromEntries(list.map(({ field, code }) => [field, code]));
  return { ...state, errors, ...(errors.direction ? { ...clearTrip, trip: null } : {}) };
};

/** Values for GET /trips, or null while one of them is missing or wrong. */
export const tripQuery = ({ values: v, lines }) => {
  if (!v.stop || !normalizeLine(v.line) || lineIsWrong({ values: v, lines })) return null;
  if (!validateIsoIncidentDate(v.date).valid || !parseDepartureTime(v.time).valid) return null;
  return { date: v.date, stop: String(v.stop.code), line: normalizeLine(v.line), time: v.time };
};

/** Every error that can be found without the server, { [field]: code }. */
export const validate = ({ values: v, lines, trips, trip }) => {
  const errors = {};
  const check = (field, value, code, isValid) => {
    if (!String(value ?? '').trim()) errors[field] = 'REQUIRED';
    else if (!isValid(value)) errors[field] = code;
  };
  const date = validateIsoIncidentDate(v.date);
  if (!v.date) errors.date = 'REQUIRED';
  else if (!date.valid) errors.date = date.reason === 'out_of_range' ? 'DATE_OUT_OF_RANGE' : 'DATE_INVALID';
  if (!v.stop) errors.stop = v.stopText.trim() ? 'STOP_NOT_SELECTED' : 'REQUIRED';
  if (!normalizeLine(v.line)) errors.line = 'REQUIRED';
  else if (lineIsWrong({ values: v, lines })) errors.line = 'LINE_NOT_AT_STOP';
  check('time', v.time, 'TIME_INVALID', (t) => parseDepartureTime(t).valid);
  if (date.valid && v.time && !errors.time && departureWindow(v.date, v.time).inFuture) errors.time = 'TIME_IN_FUTURE';
  if (trips?.length > 1 && !trip) errors.direction = 'DIRECTION_REQUIRED';
  if (!v.reason) errors.reason = 'REQUIRED';
  if (Number(v.reason) === LATE_REASON) check('arrival', v.arrival, 'ARRIVAL_INVALID', (t) => parseDepartureTime(t).valid);
  check('tz', v.tz, 'INVALID_ID', (x) => validateIsraeliId(x).valid);
  check('firstName', v.firstName, 'NAME_INVALID', normalizeName);
  check('lastName', v.lastName, 'NAME_INVALID', normalizeName);
  check('phone', v.phone, 'PHONE_INVALID', normalizeContactPhone);
  check('email', v.email, 'EMAIL_INVALID', normalizeEmail);
  return errors;
};

/** Body of POST /complaints. */
export const toPayload = ({ values: v, trips, trip }, captchaToken) => ({
  date: v.date,
  stop: String(v.stop.code),
  line: normalizeLine(v.line),
  time: v.time,
  // Only a trip that is on the screen now; otherwise the server finds it again
  ...(trips && trip ? { directionId: trip.directionId, plannedDepartureAt: trip.plannedDepartureAt } : {}),
  reasonId: Number(v.reason),
  ...(Number(v.reason) === LATE_REASON ? { arrivalTime: v.arrival } : {}),
  tz: v.tz.trim(),
  firstName: v.firstName,
  lastName: v.lastName,
  phone: v.phone,
  email: v.email,
  website: v.website,
  ...(captchaToken ? { captchaToken } : {}),
});

/** First and last date accepted, 'YYYY-MM-DD' (Israel time). */
export const dateLimits = (now = new Date()) => {
  const { year, month, day } = todayInIsrael(now);
  const max = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { min: shiftLocal(`${max}T00:00:00`, -MAX_DAYS_BACK).slice(0, 10), max };
};
