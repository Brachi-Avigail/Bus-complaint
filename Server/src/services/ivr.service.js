import { env } from '../config/env.js';
import { ivrMessages } from '../config/ivrMessages.js';
import {
  readDigits,
  digits,
  dynamic,
  messageAndHangup,
  emptyResponse,
} from '../utils/yemotResponse.js';
import { validateIsraeliId, maskId, ID_MIN_LENGTH } from './idValidator.js';
import * as callState from './callStateStore.js';
import { getStopNameByCode } from './stops.service.js';
import {
  getLineRoutesAtStop,
  routeEnds,
  findTripsByOriginDeparture,
  isScheduleDateCovered,
  findSameWeekdayScheduleDate,
  getTripStopsForComplaint,
} from './lines.service.js';
import { submitIvrComplaint, findTripComplaints } from './complaints.service.js';
import { publishComplaintCreated } from './complaintEvents.js';
import { normalizeCallerPhone } from './users.service.js';
import { parseIncidentDateInput, formatHebrewDate, TODAY_KEY } from './dateValidator.js';
import {
  parseDepartureTime,
  departureWindow,
  closestTripPerDirection,
  arrivalDateTime,
  shiftLocal,
  daysBetween,
} from './departureTime.js';
import { getActiveReasons } from './reasons.service.js';
import { stopCodeParamsSchema } from '../schemas/stop.schema.js';

// Names of the Yemot variables the caller fills in
export const ID_VAR = 'ID';
export const DATE_VAR = 'DATE';
export const STATION_VAR = 'STATION';
export const LINE_VAR = 'LINE';
export const TIME_VAR = 'TIME';
export const DIRECTION_VAR = 'DIRECTION';
export const REASON_VAR = 'REASON';
export const ARRIVAL_VAR = 'ARRIVAL';
// Menu after the summary: a new variable for every summary played (SUMMARY_1, SUMMARY_2, ...).
// Yemot resends every value collected so far, so a key pressed at an earlier summary
// (e.g. 5 = change the station) must not be read as the answer to the next one.
export const SUMMARY_VAR_PREFIX = 'SUMMARY_';
export const SUMMARY_VAR_PATTERN = /^SUMMARY_\d+$/;
const summaryVar = (count) => `${SUMMARY_VAR_PREFIX}${count}`;

// complaint_reasons.reason_id of "late departure" ('יציאה מאוחרת'). Same code as the
// complaints_arrival_times_by_reason constraint in db/complaints.sql.
export const LATE_DEPARTURE_REASON_ID = 2;

// complaints.source (db/complaints.sql): confirmed with 1 in the summary, or stored when the
// call ended after the summary without 1 (hangup, too many attempts)
export const SOURCE_CONFIRMED = 'confirmed';
export const SOURCE_HANGUP = 'hangup';

// Reason code keyed on the phone (complaint_reasons.reason_id is a smallint)
const REASON_PATTERN = /^\d{1,4}$/;

// Line number keyed on the phone: 1-3 digits, not 0 (lines with letters cannot be keyed)
const LINE_PATTERN = /^\d{1,3}$/;

// Call stages, stored per call. Needed because Yemot resends every value collected
// so far: a value is read only in the stage that asked for it.
const STAGE_ID = 'id';
const STAGE_DATE = 'date';
const STAGE_STATION = 'station';
const STAGE_LINE = 'line';
const STAGE_TIME = 'time';
const STAGE_DIRECTION = 'direction';
const STAGE_REASON = 'reason';
const STAGE_ARRIVAL = 'arrival';
// Summary of every value + menu (confirm / key everything again / change one value)
const STAGE_SUMMARY = 'summary';
// Complaint being stored / stored: every later request of the call gets the same answer
const STAGE_DONE = 'done';

// Summary menu keys (3-9: CHANGES below)
const MENU_CONFIRM = '1';
const MENU_RESTART = '2';
const MENU_ARRIVAL = '9';

// ApiTime is accepted as the dial time only when it is this close to the server clock
const MAX_API_TIME_SKEW_MS = 24 * 60 * 60 * 1000;

// Longest silence the early duplicate check may add. After it the call goes on, and storing
// the complaint checks again (unique index).
const DUPLICATE_CHECK_TIMEOUT_MS = 1500;

const log = (event, data) => {
  console.log(JSON.stringify({ ts: new Date().toISOString(), source: 'ivr', event, ...data }));
};

// ---------------------------------------------------------------------------------------
// Call state (callStateStore, per ApiCallId), besides stage / failedAttempts / callerPhone /
// submittedAt:
//   draft         values keyed and checked so far: { id, keyedId, date, dateSource, station,
//                 line, lineEnds, time, trip, candidates, reason, arrival }
//   stale         kept values to check again without asking, after a change of a value
//                 they depend on: 'line', 'time', 'arrival'
//   tripStops     { key, promise }: stops of draft.trip, read in the background
//   tripComplaints { key, promise }: complaints the caller already filed about draft.trip,
//                 read in the background (early duplicate check)
//   reasonList    the reasons the caller last heard
//   summarized    the last complete set played in the summary (+ its tripStops): stored
//                 when the call ends without key 1
//   summaryCount  summaries played so far: the menu variable is SUMMARY_<summaryCount>
// ---------------------------------------------------------------------------------------

const draftOf = (state) => state?.draft ?? {};

// Merges into the draft; an undefined value removes the field
const patchDraft = (callId, state, patch) => {
  const draft = { ...draftOf(state), ...patch };
  for (const [key, value] of Object.entries(patch)) if (value === undefined) delete draft[key];
  callState.updateCall(callId, { draft });
  return draft;
};

const isStale = (state, field) => Boolean(state?.stale?.includes(field));

const markStale = (callId, state, fields) =>
  callState.updateCall(callId, { stale: [...new Set([...(state?.stale ?? []), ...fields])] });

const markFresh = (callId, state, field) =>
  callState.updateCall(callId, { stale: (state?.stale ?? []).filter((f) => f !== field) });

const toStage = (callId, stage, response) => {
  callState.updateCall(callId, { stage });
  return response;
};

const isLateDeparture = (reason) => reason?.code === LATE_DEPARTURE_REASON_ID;

// ---------------------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------------------

const askForId = (prompt) =>
  readDigits({
    prompt,
    varName: ID_VAR,
    // No max: input ends only when the caller presses "#" (or on timeout), not after the 9th digit.
    // Length is checked by the validator (more than ID_LENGTH digits -> invalid).
    maxDigits: undefined,
    minDigits: ID_MIN_LENGTH,
    timeoutSec: 10,
    blockAsterisk: true,
    blockZero: false, // IDs may start with 0
  });

// Incident date as DDMM, or 1 (TODAY_KEY) for today; input ends with "#".
// Length is checked by the validator.
const askForDate = (prompt = ivrMessages.enterDate) =>
  readDigits({
    prompt,
    varName: DATE_VAR,
    maxDigits: undefined,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: true,
    blockZero: false, // days and months may start with 0
  });

// Station number: input ends with "#"
const askForStation = (prompt = ivrMessages.enterStation) =>
  readDigits({
    prompt,
    varName: STATION_VAR,
    maxDigits: undefined,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: true,
    blockZero: false,
  });

// Line number: input ends with "#"
const askForLine = (prompt = ivrMessages.enterLine) =>
  readDigits({
    prompt,
    varName: LINE_VAR,
    maxDigits: undefined,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: true,
    blockZero: false,
  });

// Planned departure time from the origin stop, input ends with "#".
// "*" allowed as a separator (14*05). Format is checked by parseDepartureTime.
const askForTime = (prompt = ivrMessages.enterTime) =>
  readDigits({
    prompt,
    varName: TIME_VAR,
    maxDigits: undefined,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: false,
    blockZero: false,
  });

// Destination of a trip, for TTS (null when route_long_name is not in MOT format)
const tripDestination = (trip) => routeEnds(trip.route_long_name)?.to || trip.trip_headsign || null;

// Several directions left at the keyed time: "for <destination> press 1, ..."
const askForDirection = (trips) =>
  readDigits({
    prompt: ivrMessages.chooseDirection(trips.map((t, i) => tripDestination(t) ?? String(i + 1))),
    varName: DIRECTION_VAR,
    maxDigits: 1,
    minDigits: 1,
    timeoutSec: 7,
    blockAsterisk: true,
    blockZero: true,
    allowedDigits: trips.map((_, i) => String(i + 1)),
  });

// Reason code, input ends with "#". The prompt is followed by every active reason:
// "<description> הקש <code>" (code read digit by digit)
const askForReason = (reasons, prompt = ivrMessages.enterReason) =>
  readDigits({
    prompt: [
      ...prompt,
      ...reasons.flatMap((r) => [ivrMessages.reasonOption(r.description), digits(r.code)]),
    ],
    varName: REASON_VAR,
    maxDigits: undefined,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: true,
    blockZero: false,
  });

// Actual arrival time at the caller's station (late departure only), input ends with "#".
// Same formats as the departure time.
const askForArrival = (prompt = ivrMessages.enterArrival) =>
  readDigits({
    prompt,
    varName: ARRIVAL_VAR,
    maxDigits: undefined,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: false,
    blockZero: false,
  });

// Summary of a complete set + the menu, in one prompt before one read (nothing can be
// chained after read). The arrival line and key 9 only for a late departure.
const summaryPrompt = (d) => {
  const labels = ivrMessages.summaryLabels;
  const late = isLateDeparture(d.reason);
  const destination = tripDestination(d.trip);
  return [
    ...ivrMessages.summaryIntro,
    labels.id,
    digits(d.keyedId),
    labels.date,
    dynamic(formatHebrewDate(d.date)),
    labels.station,
    dynamic(d.station.name),
    labels.line,
    dynamic(d.line),
    labels.time,
    dynamic(d.time),
    ...(destination ? [ivrMessages.towards(destination)] : []),
    labels.reason,
    dynamic(d.reason.description),
    ...(late ? [labels.arrival, dynamic(d.arrival.time)] : []),
    ...ivrMessages.summaryMenu(late),
  ];
};

// Keys offered in the menu: 9 only for a late departure
const menuKeys = (d) => [
  ...['1', '2', '3', '4', '5', '6', '7', '8'],
  ...(isLateDeparture(d.reason) ? [MENU_ARRIVAL] : []),
];

const askSummary = (d, count) =>
  readDigits({
    prompt: summaryPrompt(d),
    varName: summaryVar(count),
    maxDigits: 1,
    minDigits: 1,
    timeoutSec: 10,
    blockAsterisk: true,
    blockZero: true,
    allowedDigits: menuKeys(d),
  });

// ---------------------------------------------------------------------------------------
// Storing the complaint
// ---------------------------------------------------------------------------------------

// When the caller dialed (complaints.submitted_at), as an ISO instant. Taken on the first
// request of the call: ApiTime (Unix time, seconds or milliseconds) when it is valid and
// close to the server clock, otherwise the server clock.
export const callStartTime = (apiTime, now = new Date()) => {
  const raw = String(apiTime ?? '').trim();
  const ms = /^\d{10}$/.test(raw) ? Number(raw) * 1000 : /^\d{13}$/.test(raw) ? Number(raw) : NaN;
  const valid = Number.isFinite(ms) && Math.abs(ms - now.getTime()) <= MAX_API_TIME_SKEW_MS;
  return new Date(valid ? ms : now.getTime()).toISOString();
};

// Never rejects: { ok: true, value } or { ok: false, error }. A promise kept in the call
// state must not reject unobserved (unhandled rejection).
const settle = (promise) =>
  promise.then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error })
  );

// Stops of the trip from the history. A trip taken from a substitute date (same weekday)
// is read on that date; its planned time at the stop is moved back to the incident date.
const readTripStops = async (trip, stopCode) => {
  const stops = await getTripStopsForComplaint({
    tripKey: trip.trip_key,
    serviceDate: trip.service_date,
    stopCode,
  });
  const shiftDays = trip.schedule_shift_days ?? 0;
  return shiftDays ? { ...stops, plannedAtStop: shiftLocal(stops.plannedAtStop, shiftDays) } : stops;
};

const tripStopsKey = (trip, stopCode) => `${trip.trip_key}|${trip.service_date}|${stopCode}`;

// Origin / destination / planned time at the caller's stop of the trip.
// Started as soon as the trip is known (valid time) and NOT awaited there: it runs while the
// caller keys the next values, so the end of the call does not wait for it.
const prefetchTripStops = (trip, stopCode) => ({
  key: tripStopsKey(trip, stopCode),
  promise: settle(readTripStops(trip, stopCode)),
});

// Result of the prefetch; if it failed (or it is not for this trip), one more try now
const tripStopsFor = async (callId, prefetched, trip, stopCode) => {
  const usable = prefetched?.key === tripStopsKey(trip, stopCode);
  const result = usable ? await prefetched.promise : null;
  if (result?.ok) return result.value;
  if (result) log('trip_stops_prefetch_failed', { callId, reason: result.error?.message });
  return readTripStops(trip, stopCode);
};

// Complaints the caller already filed about the trip (every reason), for the early duplicate
// check. Started when the trip is known and NOT awaited there: it runs while the caller hears
// the reasons. Uses the trip stops already being read. Started again when a value of the key changes.
const tripComplaintsKey = (d) =>
  [d.id, d.date.date, d.line, d.trip.origin_departure_at, tripStopsKey(d.trip, d.station.code)].join('|');

const readTripComplaints = async (callId, d, tripStops) => {
  const stops = await tripStops.promise;
  if (!stops.ok) throw stops.error;
  return findTripComplaints({
    callId,
    tz: d.id,
    incidentDate: d.date.date,
    lineNumber: d.line,
    plannedDepartureAt: d.trip.origin_departure_at,
    originStop: stops.value.origin,
    destinationStop: stops.value.destination,
    waitingStop: d.station,
  });
};

const prefetchTripComplaints = (callId, state) => {
  const d = draftOf(state);
  const key = tripComplaintsKey(d);
  if (state.tripComplaints?.key === key) return;
  const promise = settle(readTripComplaints(callId, d, state.tripStops));
  callState.updateCall(callId, { tripComplaints: { key, promise } });
};

// Id of the stored complaint that the complete key (trip + reason) repeats, or null.
// Never rejects: when the check fails or takes too long the call goes on.
const findDuplicate = async (callId, state) => {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, error: new Error('timeout') }),
      DUPLICATE_CHECK_TIMEOUT_MS
    );
  });
  const result = await Promise.race([state.tripComplaints.promise, timeout]);
  clearTimeout(timer);
  if (!result.ok) {
    log('duplicate_check_failed', {
      callId,
      reason: result.error?.message,
      code: result.error?.details?.code,
    });
    return null;
  }
  const { reason } = draftOf(state);
  return result.value.find((c) => c.reasonId === reason?.code)?.complaintId ?? null;
};

// Everything saveComplaint needs, copied out of the call state (the state is replaced
// before the complaint is stored)
const recordOf = (state) => ({
  values: state.summarized,
  tripStops: state.summarized.tripStops,
  callerPhone: state.callerPhone,
  submittedAt: state.submittedAt,
});

// Stores user + complaint, logs the outcome, returns the final answer. Never rejects and
// does not touch the call state.
// Success -> "details received"; the same complaint already stored by another call -> "already
// filed" (nothing stored, dashboards not told); failure -> "could not store", masked ID in the log.
const saveComplaint = async (call, record, source) => {
  let loggedId;
  try {
    const { values: d } = record;
    const { trip, station, reason } = d;
    const isLate = isLateDeparture(reason);
    const tz = d.id;
    loggedId = env.LOG_FULL_ID ? tz : maskId(tz);
    const details = {
      callId: call.callId,
      phone: call.phone,
      id: loggedId,
      source,
      date: d.date.date,
      station: station.code,
      stopName: station.name,
      line: d.line,
      time: d.time,
      tripKey: trip.trip_key,
      directionId: trip.direction_id,
      plannedDeparture: trip.origin_departure_at,
      // Set only when the schedule of another date (same weekday) was used
      scheduleDate: trip.schedule_date,
      reason: reason.code,
      reasonDescription: reason.description,
      ...(isLate ? { actualArrival: d.arrival.at } : {}),
    };

    const stops = await tripStopsFor(call.callId, record.tripStops, trip, station.code);
    const saved = await submitIvrComplaint({
      callId: call.callId,
      tz,
      phone: record.callerPhone,
      submittedAt: record.submittedAt,
      incidentDate: d.date.date,
      lineNumber: d.line,
      waitingStop: station,
      reasonId: reason.code,
      agencyName: trip.agency_name,
      plannedDepartureAt: trip.origin_departure_at,
      routeDesc: trip.route_desc,
      histTripKey: trip.trip_key,
      actualArrivalAt: isLate ? d.arrival.at : null,
      originStop: stops.origin,
      destinationStop: stops.destination,
      plannedArrivalAt: isLate ? stops.plannedAtStop : null,
      source,
    });
    if (saved.duplicate) {
      // No ID or phone in this log, not even masked
      log('complaint_duplicate', {
        callId: call.callId,
        complaintId: saved.complaintId,
        step: 'save',
        source,
      });
      return messageAndHangup(ivrMessages.duplicateComplaint);
    }
    log('details_received', {
      ...details,
      complaintId: saved.complaintId,
      created: saved.created,
      userCreated: saved.userCreated,
    });
    // Open admin dashboards get the new complaint. Not awaited: never delays the caller.
    if (saved.created) publishComplaintCreated(saved.complaintId);
    return messageAndHangup(ivrMessages.detailsReceived);
  } catch (err) {
    // err.details may hold row values (personal data): only the message and the code
    log('complaint_save_failed', {
      callId: call.callId,
      id: loggedId,
      source,
      reason: err.message,
      code: err.details?.code,
    });
    return messageAndHangup(ivrMessages.saveFailed);
  }
};

// Key 1 in the summary: store the complaint, thank the caller (or say it failed), hang up.
// The state keeps only stage "done" + the answer (no personal data): a request repeated by
// Yemot while storing waits for the same answer, and a hangup notice stores nothing more.
const finishCall = (call, state) => {
  const record = recordOf(state);
  callState.clearCall(call.callId);
  const finishing = saveComplaint(call, record, SOURCE_CONFIRMED).then((response) => {
    callState.updateCall(call.callId, { stage: STAGE_DONE, finalResponse: response });
    return response;
  });
  callState.updateCall(call.callId, { stage: STAGE_DONE, finalResponse: finishing });
  return finishing;
};

// The caller reached the summary but the call ends without key 1 (hangup, too many attempts):
// the last summarized set is stored in the background; the answer does not wait for it.
// Stage "done" is set first, so a repeated hangup notice stores nothing more.
const storeSummarizedInBackground = (call, state, finalResponse) => {
  const record = recordOf(state);
  callState.clearCall(call.callId);
  callState.updateCall(call.callId, { stage: STAGE_DONE, finalResponse });
  log('storing_unconfirmed', { callId: call.callId });
  saveComplaint(call, record, SOURCE_HANGUP); // never rejects; a failure is logged
};

// The early check found the same complaint: say so and hang up. Nothing is stored, not even an
// earlier summarized set (the caller replaced it). Stage "done": a repeated request gets the
// same answer, and a hangup notice stores nothing.
const endAsDuplicate = (call, complaintId) => {
  const finalResponse = messageAndHangup(ivrMessages.duplicateComplaint);
  callState.clearCall(call.callId);
  callState.updateCall(call.callId, { stage: STAGE_DONE, finalResponse });
  log('complaint_duplicate', { callId: call.callId, complaintId, step: 'precheck' });
  return finalResponse;
};

// Ends the call with a message. If a summary was already played, its set is stored.
const endCall = (call, state, message) => {
  const response = messageAndHangup(message);
  if (state?.summarized) storeSummarizedInBackground(call, state, response);
  else callState.clearCall(call.callId);
  return response;
};

// ---------------------------------------------------------------------------------------
// Checks shared by a newly keyed value and the re-check after a change
// ---------------------------------------------------------------------------------------

// The line must stop at the station. Returns { lineEnds } or { response } (say so, ask again).
const checkLineAtStation = async (callId, line, station) => {
  const routes = await getLineRoutesAtStop(line, station.code);
  if (routes.length === 0) {
    log('line_not_at_station', { callId, line, station: station.code });
    return {
      response: askForLine([
        ...ivrMessages.lineNotAtStation(line, station.name),
        ...ivrMessages.reenterLine,
      ]),
    };
  }
  // Origin / destination of the line at this station, for the "no trip" message.
  // null when its routes there do not share one pair (several directions).
  const ends = [...new Set(routes.map((r) => JSON.stringify(routeEnds(r.longName))))];
  return { lineEnds: ends.length === 1 ? JSON.parse(ends[0]) : null };
};

// Keeps the trip in the draft and starts reading its stops (not awaited). A new trip means
// the arrival time (late departure) is checked again against its departure.
const setTrip = (callId, state, time, trip) => {
  const d = patchDraft(callId, state, { time, trip, candidates: undefined });
  markFresh(callId, state, 'time');
  if (state.tripStops?.key !== tripStopsKey(trip, d.station.code)) {
    callState.updateCall(callId, { tripStops: prefetchTripStops(trip, d.station.code) });
  }
  if (d.arrival) markStale(callId, state, ['arrival']);
};

// The time is dropped and asked again
const dropTime = (callId, state) => {
  patchDraft(callId, state, { time: undefined, trip: undefined, candidates: undefined });
  markFresh(callId, state, 'time');
};

// Planned trip of the line that stops at the station and left its origin at the time
// (+/- TIME_TOLERANCE_MIN) on the incident date. Used for a newly keyed time and to check a
// kept time again. preferDirection: direction_id kept silently when several directions match
// (undefined = the caller picks). Returns null when the trip is set, otherwise the answer.
const resolveTrip = async (call, state, time, preferDirection) => {
  const callId = call.callId;
  const d = draftOf(state);
  const date = d.date.date;

  const searchWindow = departureWindow(date, time);
  if (searchWindow.inFuture) {
    log('time_in_future', { callId, at: searchWindow.at });
    dropTime(callId, state);
    return toStage(
      callId,
      STAGE_TIME,
      askForTime([...ivrMessages.timeInFuture, ...ivrMessages.reenterTime])
    );
  }

  const { line } = d;
  const stationCode = d.station.code;
  const search = (shiftDays = 0) =>
    findTripsByOriginDeparture({
      stopCode: stationCode,
      line,
      from: shiftLocal(searchWindow.from, -shiftDays),
      to: shiftLocal(searchWindow.to, -shiftDays),
    });
  let trips = await search();

  if (trips.length === 0) {
    // Date missing from the history: use the planned schedule of the nearest stored date
    // on the same weekday. Trip times are moved back to the incident date.
    const covered = await isScheduleDateCovered(date);
    const scheduleDate = covered ? null : await findSameWeekdayScheduleDate(date);
    if (scheduleDate) {
      const shiftDays = daysBetween(scheduleDate, date);
      trips = (await search(shiftDays)).map((t) => ({
        ...t,
        origin_departure_at: shiftLocal(t.origin_departure_at, shiftDays),
        schedule_date: scheduleDate,
        schedule_shift_days: shiftDays,
      }));
      log('schedule_substituted', { callId, date, scheduleDate, tripsFound: trips.length });
    }

    if (trips.length === 0) {
      const checked = covered || Boolean(scheduleDate);
      log(checked ? 'no_trip_at_time' : 'schedule_not_covered', {
        callId,
        line,
        station: stationCode,
        at: searchWindow.at,
        ...(scheduleDate ? { scheduleDate } : {}),
      });
      if (!checked) {
        // No history for that date and no same-weekday substitute: another time cannot help
        if (state.summarized) {
          // After the summary (a change): apologize and ask for another date. The time
          // is kept and checked against the new date.
          patchDraft(callId, state, { date: undefined, dateSource: undefined });
          markStale(callId, state, ['time']);
          return toStage(
            callId,
            STAGE_DATE,
            askForDate([...ivrMessages.scheduleUnavailable, ...ivrMessages.reenterDate])
          );
        }
        // Before the summary: apologize and hang up (no complaint is stored)
        return endCall(call, state, ivrMessages.scheduleUnavailable);
      }
      dropTime(callId, state);
      return toStage(
        callId,
        STAGE_TIME,
        askForTime([...ivrMessages.noTripAtTime(line, d.lineEnds, time), ...ivrMessages.reenterTime])
      );
    }
  }

  const candidates = closestTripPerDirection(trips, searchWindow.at);
  let chosen;
  if (candidates.length === 1) [chosen] = candidates;
  else if (preferDirection !== undefined) {
    chosen = candidates.find((t) => t.direction_id === preferDirection);
  }

  if (!chosen) {
    patchDraft(callId, state, { time, trip: undefined, candidates });
    markFresh(callId, state, 'time');
    log('time_direction_ambiguous', { callId, line, directions: candidates.length });
    return toStage(callId, STAGE_DIRECTION, askForDirection(candidates));
  }

  setTrip(callId, state, time, chosen);
  log('time_received', { callId, time, tripKey: chosen.trip_key });
  return null;
};

// Reads the active reasons and asks for one. No active reason -> error message + hang up.
// The list is kept in the call state: the code keyed next is checked against the same list
// the caller heard, without another read.
const promptForReason = async (call, state, prompt) => {
  const reasons = await getActiveReasons();
  if (reasons.length === 0) {
    log('no_active_reasons', { callId: call.callId });
    return endCall(call, state, ivrMessages.error);
  }
  callState.updateCall(call.callId, { reasonList: reasons, stage: STAGE_REASON });
  return askForReason(reasons, prompt);
};

// Plays the summary of the complete draft and keeps it as the set stored without key 1
const showSummary = (call, state) => {
  const d = draftOf(state);
  const count = (state.summaryCount ?? 0) + 1;
  callState.updateCall(call.callId, {
    stage: STAGE_SUMMARY,
    summaryCount: count,
    stale: [],
    summarized: { ...d, tripStops: state.tripStops },
  });
  log('summary_played', { callId: call.callId, count });
  return askSummary(d, count);
};

/**
 * Next step after a valid value: the first missing value is asked for; values marked stale
 * (after a change) are checked again without asking, and asked only when no longer valid.
 * Once the trip and the reason are known, a complaint already stored ends the call.
 * When everything is complete and valid, the summary is played.
 */
const advance = async (call, state) => {
  const callId = call.callId;
  let d = draftOf(state);

  if (!d.id) return toStage(callId, STAGE_ID, askForId(ivrMessages.enterId));
  if (!d.date) return toStage(callId, STAGE_DATE, askForDate());
  if (!d.station) return toStage(callId, STAGE_STATION, askForStation());
  if (!d.line) return toStage(callId, STAGE_LINE, askForLine());

  if (isStale(state, 'line')) {
    const result = await checkLineAtStation(callId, d.line, d.station);
    markFresh(callId, state, 'line');
    if (result.response) {
      patchDraft(callId, state, { line: undefined, lineEnds: undefined });
      return toStage(callId, STAGE_LINE, result.response);
    }
    d = patchDraft(callId, state, { lineEnds: result.lineEnds });
  }

  if (!d.time) return toStage(callId, STAGE_TIME, askForTime());
  if (isStale(state, 'time') || !d.trip) {
    const answer = await resolveTrip(call, state, d.time, d.trip?.direction_id);
    if (answer) return answer;
    d = draftOf(state);
  }

  prefetchTripComplaints(callId, state);
  if (!d.reason) return promptForReason(call, state);

  // Before the arrival time and the summary: the caller does not key more for nothing
  const duplicateId = await findDuplicate(callId, state);
  const current = callState.getCall(callId);
  // The call ended (hangup) during the check: do not bring its state back
  if (current !== state) return current?.finalResponse ?? emptyResponse();
  // The same request, repeated during the check, already played the summary
  if (state.stage === STAGE_SUMMARY) return askSummary(draftOf(state), state.summaryCount);
  if (duplicateId !== null) return endAsDuplicate(call, duplicateId);

  if (isLateDeparture(d.reason)) {
    if (!d.arrival) return toStage(callId, STAGE_ARRIVAL, askForArrival());
    if (isStale(state, 'arrival')) {
      // Same keyed time, put on the date of the (new) trip's departure
      markFresh(callId, state, 'arrival');
      const { at, inFuture } = arrivalDateTime(d.trip.origin_departure_at, d.arrival.time);
      if (inFuture) {
        log('arrival_in_future', { callId, at });
        patchDraft(callId, state, { arrival: undefined });
        return toStage(
          callId,
          STAGE_ARRIVAL,
          askForArrival([...ivrMessages.arrivalInFuture, ...ivrMessages.reenterArrival])
        );
      }
      d = patchDraft(callId, state, { arrival: { time: d.arrival.time, at } });
    }
  } else if (d.arrival) {
    // No longer a late departure: the arrival time is not kept
    d = patchDraft(callId, state, { arrival: undefined });
  }

  return showSummary(call, state);
};

// ---------------------------------------------------------------------------------------
// Stage handlers: each one checks the keyed value at once (errors are played and the value
// is asked again, as before); a valid value goes into the draft and the flow moves on.
// ---------------------------------------------------------------------------------------

// Stage "id"
const handleIdEntry = (call, state) => {
  if (call.id === undefined) return askForId(ivrMessages.enterId);

  const result = validateIsraeliId(call.id);

  if (result.valid) {
    patchDraft(call.callId, state, { id: result.id, keyedId: call.id.trim() });
    log('id_received', {
      callId: call.callId,
      phone: call.phone,
      apiTime: call.apiTime,
      id: env.LOG_FULL_ID ? result.id : maskId(result.id),
    });
    return advance(call, state);
  }

  const attempts = callState.recordFailedAttempt(call.callId);
  // Never log the keyed value here, only the reason and its shape
  log('invalid_id', {
    callId: call.callId,
    reason: result.reason,
    inputLength: call.id.length,
    idValuesReceived: call.idValuesReceived,
    attempts,
  });

  if (env.IVR_MAX_ATTEMPTS > 0 && attempts >= env.IVR_MAX_ATTEMPTS) {
    return endCall(call, state, ivrMessages.tooManyAttempts);
  }

  return askForId([...ivrMessages.invalidId, ...ivrMessages.enterId]);
};

// Stage "date": 1 = today, otherwise DDMM within the last 30 days.
// "Today" is resolved here, once, and kept in the state: a call that passes midnight keeps it.
const handleDate = (call, state) => {
  if (!call.date) return askForDate();

  const result = parseIncidentDateInput(call.date);
  if (!result.valid) {
    log('invalid_date', { callId: call.callId, reason: result.reason });
    const message =
      result.reason === 'out_of_range' ? ivrMessages.dateOutOfRange : ivrMessages.invalidDate;
    return askForDate([...message, ...ivrMessages.reenterDate]);
  }

  const dateSource = String(call.date).trim() === TODAY_KEY ? 'today' : 'ddmm';
  patchDraft(call.callId, state, { date: result, dateSource });
  log('date_received', { callId: call.callId, date: result.date, source: dateSource });
  return advance(call, state);
};

// Stage "station": number valid and known
const handleStation = async (call, state) => {
  if (!call.station) return askForStation();

  // Same rules as GET /api/stops/:code (1-5 digits, not 0)
  const parsed = stopCodeParamsSchema.safeParse({ code: call.station });
  if (!parsed.success) {
    log('invalid_station', { callId: call.callId, inputLength: call.station.length });
    return askForStation([...ivrMessages.invalidStation, ...ivrMessages.reenterStation]);
  }
  const stopCode = parsed.data.code;

  let stopName;
  try {
    stopName = await getStopNameByCode(stopCode);
  } catch (err) {
    if (err.statusCode !== 404) throw err; // DB error -> error message + hang up
    log('station_not_found', { callId: call.callId, station: stopCode });
    return askForStation([...ivrMessages.stationNotFound, ...ivrMessages.reenterStation]);
  }

  patchDraft(call.callId, state, { station: { code: stopCode, name: stopName } });
  log('station_received', { callId: call.callId, station: stopCode, stopName });
  return advance(call, state);
};

// Stage "line": number valid and the line stops at the station
const handleLine = async (call, state) => {
  if (!call.line) return askForLine();

  if (!LINE_PATTERN.test(call.line) || Number(call.line) === 0) {
    log('invalid_line', { callId: call.callId, inputLength: call.line.length });
    return askForLine([...ivrMessages.invalidLine, ...ivrMessages.reenterLine]);
  }
  const line = String(Number(call.line)); // "048" -> "48", as stored in route_short_name

  const { station } = draftOf(state);
  const result = await checkLineAtStation(call.callId, line, station);
  if (result.response) return result.response;

  patchDraft(call.callId, state, { line, lineEnds: result.lineEnds });
  markFresh(call.callId, state, 'line');
  log('line_received', { callId: call.callId, line, station: station.code });
  return advance(call, state);
};

// Stage "time": normalize the keyed time, reject the future, require a planned trip.
// Several directions -> the caller picks one.
const handleTime = async (call, state) => {
  if (!call.time) return askForTime();

  const parsed = parseDepartureTime(call.time);
  if (!parsed.valid) {
    log('invalid_time', { callId: call.callId, reason: parsed.reason });
    return askForTime([...ivrMessages.invalidTime, ...ivrMessages.reenterTime]);
  }

  const answer = await resolveTrip(call, state, parsed.time, undefined);
  return answer ?? advance(call, state);
};

// Stage "direction": the caller picks one of the trips that left at that time
const handleDirection = (call, state) => {
  const { time, candidates } = draftOf(state);
  const trip = candidates?.[Number(call.direction) - 1];
  if (!/^\d$/.test(call.direction ?? '') || !trip) return askForDirection(candidates);

  setTrip(call.callId, state, time, trip);
  log('time_received', { callId: call.callId, time, tripKey: trip.trip_key });
  return advance(call, state);
};

// Stage "reason": the code must be one of the reasons the caller just heard (kept in the state;
// read again only when the state has no list, e.g. after a server restart)
const handleReason = async (call, state) => {
  if (!call.reason) return promptForReason(call, state);

  const reasons = state.reasonList ?? (await getActiveReasons());
  const reason = REASON_PATTERN.test(call.reason)
    ? reasons.find((r) => r.code === Number(call.reason))
    : undefined;

  if (!reason) {
    log('invalid_reason', { callId: call.callId, inputLength: call.reason.length });
    return promptForReason(call, state, [...ivrMessages.invalidReason, ...ivrMessages.reenterReason]);
  }

  patchDraft(call.callId, state, { reason });
  log('reason_received', { callId: call.callId, reason: reason.code });
  return advance(call, state);
};

// Stage "arrival" (late departure only): format and "not in the future" only. No schedule
// lookup during the call (the planned arrival at the station is not computed here).
const handleArrival = (call, state) => {
  if (!call.arrival) return askForArrival();

  const parsed = parseDepartureTime(call.arrival);
  if (!parsed.valid) {
    log('invalid_arrival', { callId: call.callId, reason: parsed.reason });
    return askForArrival([...ivrMessages.invalidArrival, ...ivrMessages.reenterArrival]);
  }

  const { at, inFuture } = arrivalDateTime(draftOf(state).trip.origin_departure_at, parsed.time);
  if (inFuture) {
    log('arrival_in_future', { callId: call.callId, at });
    return askForArrival([...ivrMessages.arrivalInFuture, ...ivrMessages.reenterArrival]);
  }

  patchDraft(call.callId, state, { arrival: { time: parsed.time, at } });
  markFresh(call.callId, state, 'arrival');
  log('arrival_received', { callId: call.callId, at });
  return advance(call, state);
};

// Summary keys 3-9: the values removed from the draft, the kept values that depend on them
// (checked again), the stage and the question
const CHANGES = {
  3: {
    name: 'id',
    remove: ['id', 'keyedId'],
    stale: [],
    stage: STAGE_ID,
    ask: () => askForId(ivrMessages.reenterId),
  },
  // The line does not depend on the date
  4: {
    name: 'date',
    remove: ['date', 'dateSource'],
    stale: ['time', 'arrival'],
    stage: STAGE_DATE,
    ask: () => askForDate(ivrMessages.reenterDate),
  },
  5: {
    name: 'station',
    remove: ['station'],
    stale: ['line', 'time', 'arrival'],
    stage: STAGE_STATION,
    ask: () => askForStation(ivrMessages.reenterStation),
  },
  6: {
    name: 'line',
    remove: ['line', 'lineEnds'],
    stale: ['time', 'arrival'],
    stage: STAGE_LINE,
    ask: () => askForLine(ivrMessages.reenterLine),
  },
  // The trip is removed too: the caller picks the direction again when several match
  7: {
    name: 'time',
    remove: ['time', 'trip', 'candidates'],
    stale: ['arrival'],
    stage: STAGE_TIME,
    ask: () => askForTime(ivrMessages.reenterTime),
  },
  // A new late departure without an arrival asks for it; another reason drops it (advance)
  8: {
    name: 'reason',
    remove: ['reason'],
    stale: [],
    stage: STAGE_REASON,
    ask: (call, state) => promptForReason(call, state, ivrMessages.reenterReason),
  },
  9: {
    name: 'arrival',
    remove: ['arrival'],
    stale: [],
    stage: STAGE_ARRIVAL,
    ask: () => askForArrival(ivrMessages.reenterArrival),
  },
};

// Stage "summary": 1 = store; 2 = clear everything, key it all again; 3-9 = change one value
const handleSummary = (call, state) => {
  const d = draftOf(state);
  const count = state.summaryCount;
  const key = call.summaryKeys?.[summaryVar(count)];

  // Missing, or not offered (e.g. 9 without a late departure): play the summary again
  if (!key || !menuKeys(d).includes(key)) return askSummary(d, count);

  if (key === MENU_CONFIRM) return finishCall(call, state);

  if (key === MENU_RESTART) {
    // summarized is kept: it is stored if the call ends before the next summary
    callState.updateCall(call.callId, { draft: {}, stale: [], tripStops: undefined, stage: STAGE_ID });
    log('restart_requested', { callId: call.callId });
    return askForId(ivrMessages.reenterId);
  }

  const change = CHANGES[key];
  patchDraft(call.callId, state, Object.fromEntries(change.remove.map((f) => [f, undefined])));
  callState.updateCall(call.callId, { stale: change.stale, stage: change.stage });
  log('change_requested', { callId: call.callId, value: change.name });
  return change.ask(call, state);
};

/**
 * Call flow. Input: normalized call params. Output: Yemot response body.
 *   hangup                  -> summary played and not confirmed: store its last set in the
 *                              background (source "hangup"); done: nothing; else clear the state
 *   stage done              -> the same final answer again (Yemot repeated the request)
 *   hidden / invalid phone  -> "cannot complain from a hidden number", hang up
 *   new call                -> keep the phone and the dial time, welcome + read ID
 *   id, date, station, line, time, direction, reason, arrival
 *                           -> check the value at once (invalid -> say so, ask again);
 *                              valid -> the next missing value, no confirmation per value.
 *                              A valid time starts reading the trip's stops (not awaited).
 *   trip and reason known   -> same complaint already stored: say so, hang up, store nothing
 *   all values complete     -> summary of everything + menu (stage summary)
 *   summary 1               -> store user + complaint, thank you (or "already filed"), hang up
 *   summary 2               -> clear every value, ask for the ID again
 *   summary 3-9             -> ask for that value again; the values depending on it are checked
 *                              again (asked only when no longer valid), then the summary again
 */
export const handleIvrRequest = async (call) => {
  if (call.hangup) {
    if (call.callId) {
      const state = callState.getCall(call.callId);
      if (state?.stage === STAGE_DONE) {
        // Already confirmed / stored: keep "done" until the TTL, store nothing more
      } else if (state?.summarized) {
        storeSummarizedInBackground(call, state, emptyResponse());
      } else {
        callState.clearCall(call.callId);
      }
    }
    log('hangup', { callId: call.callId });
    return emptyResponse();
  }

  if (!call.callId) {
    // Without ApiCallId the call state cannot be tracked
    log('missing_call_id', { phone: call.phone });
    return messageAndHangup(ivrMessages.error);
  }

  const existing = callState.getCall(call.callId);

  if (existing?.stage === STAGE_DONE) return existing.finalResponse;

  // First request of the call (or the state was lost): the complaint needs the caller's
  // phone, so hidden / unrecognized numbers are stopped before anything is keyed
  if (!existing?.callerPhone) {
    const callerPhone = normalizeCallerPhone(call.phone);
    if (!callerPhone) {
      log('phone_not_identified', { callId: call.callId, phoneLength: call.phone?.length ?? 0 });
      callState.clearCall(call.callId);
      return messageAndHangup(ivrMessages.phoneNotIdentified);
    }
    callState.updateCall(call.callId, { callerPhone, submittedAt: callStartTime(call.apiTime) });
  }
  const state = callState.getCall(call.callId);

  switch (existing?.stage) {
    case STAGE_DATE:
      return handleDate(call, state);
    case STAGE_STATION:
      return handleStation(call, state);
    case STAGE_LINE:
      return handleLine(call, state);
    case STAGE_TIME:
      return handleTime(call, state);
    case STAGE_DIRECTION:
      return handleDirection(call, state);
    case STAGE_REASON:
      return handleReason(call, state);
    case STAGE_ARRIVAL:
      return handleArrival(call, state);
    case STAGE_SUMMARY:
      return handleSummary(call, state);
    default:
      break;
  }

  if (!existing && call.id === undefined) {
    callState.updateCall(call.callId, { stage: STAGE_ID });
    log('call_started', { callId: call.callId, phone: call.phone });
    return askForId([...ivrMessages.welcome, ...ivrMessages.enterId]);
  }

  // Stage "id" (also used when the state was lost, e.g. after a server restart)
  return handleIdEntry(call, state);
};

// Response used when anything unexpected fails
export const errorResponse = () => messageAndHangup(ivrMessages.error);
