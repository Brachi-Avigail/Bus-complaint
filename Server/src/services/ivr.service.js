import { env } from '../config/env.js';
import { ivrMessages } from '../config/ivrMessages.js';
import { readDigits, digits, messageAndHangup, emptyResponse } from '../utils/yemotResponse.js';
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
import { submitIvrComplaint } from './complaints.service.js';
import { publishComplaintCreated } from './complaintEvents.js';
import { normalizeCallerPhone } from './users.service.js';
import { validateIncidentDate, formatHebrewDate } from './dateValidator.js';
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
export const CONFIRM_VAR = 'CONFIRM';
export const DATE_VAR = 'DATE';
export const DATE_CONFIRM_VAR = 'DATE_CONFIRM';
export const STATION_VAR = 'STATION';
// Separate from CONFIRM: the old CONFIRM=1 (ID step) is resent with every later request
export const STATION_CONFIRM_VAR = 'STATION_CONFIRM';
export const LINE_VAR = 'LINE';
export const LINE_CONFIRM_VAR = 'LINE_CONFIRM';
export const TIME_VAR = 'TIME';
export const DIRECTION_VAR = 'DIRECTION';
export const TIME_CONFIRM_VAR = 'TIME_CONFIRM';
export const REASON_VAR = 'REASON';
export const REASON_CONFIRM_VAR = 'REASON_CONFIRM';
export const ARRIVAL_VAR = 'ARRIVAL';
export const ARRIVAL_CONFIRM_VAR = 'ARRIVAL_CONFIRM';

// complaint_reasons.reason_id of "late departure" ('יציאה מאוחרת'). Same code as the
// complaints_arrival_times_by_reason constraint in db/complaints.sql.
export const LATE_DEPARTURE_REASON_ID = 2;

// Reason code keyed on the phone (complaint_reasons.reason_id is a smallint)
const REASON_PATTERN = /^\d{1,4}$/;

// Line number keyed on the phone: 1-3 digits, not 0 (lines with letters cannot be keyed)
const LINE_PATTERN = /^\d{1,3}$/;

const CONFIRM_YES = '1';
const CONFIRM_CHANGE = '2';

// Call stages, stored per call. Needed because Yemot resends every value collected
// so far (e.g. an old CONFIRM=2 arrives together with the newly keyed ID).
const STAGE_ID = 'id';
const STAGE_CONFIRM = 'confirm';
const STAGE_DATE = 'date';
const STAGE_DATE_CONFIRM = 'date_confirm';
const STAGE_STATION = 'station';
const STAGE_STATION_CONFIRM = 'station_confirm';
const STAGE_LINE = 'line';
const STAGE_LINE_CONFIRM = 'line_confirm';
const STAGE_TIME = 'time';
const STAGE_DIRECTION = 'direction';
const STAGE_TIME_CONFIRM = 'time_confirm';
const STAGE_REASON = 'reason';
const STAGE_REASON_CONFIRM = 'reason_confirm';
const STAGE_ARRIVAL = 'arrival';
const STAGE_ARRIVAL_CONFIRM = 'arrival_confirm';
// Complaint being stored / stored: every later request of the call gets the same answer
const STAGE_DONE = 'done';

// ApiTime is accepted as the dial time only when it is this close to the server clock
const MAX_API_TIME_SKEW_MS = 24 * 60 * 60 * 1000;

const log = (event, data) => {
  console.log(JSON.stringify({ ts: new Date().toISOString(), source: 'ivr', event, ...data }));
};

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

// One key: 1 (confirm) or 2 (change)
const askConfirmOrChange = (prompt, varName) =>
  readDigits({
    prompt: [...prompt, ...ivrMessages.confirmOptions],
    varName,
    maxDigits: 1,
    minDigits: 1,
    timeoutSec: 7,
    blockAsterisk: true,
    blockZero: true,
    allowedDigits: [CONFIRM_YES, CONFIRM_CHANGE],
  });

// "You keyed 0 3 9 ... To confirm press 1, to change press 2"
const askToConfirm = (keyedId) =>
  askConfirmOrChange([...ivrMessages.confirmPrefix, digits(keyedId)], CONFIRM_VAR);

// Incident date as DDMM, input ends with "#". Length is checked by the validator.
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

// "The date you keyed is 15 בנובמבר 2026. To confirm press 1, to change press 2"
const askToConfirmDate = (spokenDate) =>
  askConfirmOrChange([...ivrMessages.dateConfirmPrefix, spokenDate], DATE_CONFIRM_VAR);

// "The station you keyed is <stop name>. To confirm press 1, to change press 2"
const askToConfirmStation = (stopName) =>
  askConfirmOrChange([...ivrMessages.stationConfirmPrefix, stopName], STATION_CONFIRM_VAR);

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

// "The line you keyed is 480. To confirm press 1, to change press 2"
const askToConfirmLine = (line) =>
  askConfirmOrChange([...ivrMessages.lineConfirmPrefix, line], LINE_CONFIRM_VAR);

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

// "The departure time you keyed is 14:05 towards <destination>. To confirm press 1, to change press 2"
const askToConfirmTime = ({ time, trip }) => {
  const destination = tripDestination(trip);
  return askConfirmOrChange(
    [
      ...ivrMessages.timeConfirmPrefix,
      time,
      ...(destination ? [ivrMessages.towards(destination)] : []),
    ],
    TIME_CONFIRM_VAR
  );
};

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

// "The complaint reason you keyed is <description>. To confirm press 1, to change press 2"
const askToConfirmReason = (reason) =>
  askConfirmOrChange([...ivrMessages.reasonConfirmPrefix, reason.description], REASON_CONFIRM_VAR);

// Reads the active reasons and asks for one. No active reason -> error message + hang up.
// The list is kept in the call state: the code keyed next is checked against the same list
// the caller heard, without another read.
const promptForReason = async (callId, prompt) => {
  const reasons = await getActiveReasons();
  if (reasons.length === 0) {
    log('no_active_reasons', { callId });
    callState.clearCall(callId);
    return messageAndHangup(ivrMessages.error);
  }
  callState.updateCall(callId, { reasonList: reasons });
  return askForReason(reasons, prompt);
};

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

// "The arrival time you keyed is 14:20. To confirm press 1, to change press 2"
const askToConfirmArrival = (arrival) =>
  askConfirmOrChange([...ivrMessages.arrivalConfirmPrefix, arrival.time], ARRIVAL_CONFIRM_VAR);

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

// Origin / destination / planned time at the caller's stop of the confirmed trip.
// Started as soon as the trip is confirmed and NOT awaited there: it runs while the caller
// listens to the reasons and keys one, so the end of the call does not wait for it.
const prefetchTripStops = (trip, stopCode) => settle(readTripStops(trip, stopCode));

// Result of the prefetch; if it failed (or the state has none), one more try now
const tripStopsFor = async (callId, prefetched, trip, stopCode) => {
  const result = prefetched ? await prefetched : null;
  if (result?.ok) return result.value;
  if (result) log('trip_stops_prefetch_failed', { callId, reason: result.error?.message });
  return readTripStops(trip, stopCode);
};

// Stores user + complaint, logs the outcome, returns the final answer. Never rejects.
// Success -> "details received"; failure -> "could not store", masked ID in the log.
const saveComplaint = async (call, state, extra) => {
  // Read everything before the first await: the state is replaced at the end
  const trip = state.confirmedTrip;
  const station = state.confirmedStation;
  const reason = state.confirmedReason;
  const isLate = reason.code === LATE_DEPARTURE_REASON_ID;
  const tz = state.confirmedId;
  const loggedId = env.LOG_FULL_ID ? tz : maskId(tz);
  const complaint = {
    callId: call.callId,
    tz,
    phone: state.callerPhone,
    submittedAt: state.submittedAt,
    incidentDate: state.confirmedDate,
    lineNumber: state.confirmedLine,
    waitingStop: station,
    reasonId: reason.code,
    agencyName: trip.agency_name,
    plannedDepartureAt: trip.origin_departure_at,
    routeDesc: trip.route_desc,
    histTripKey: trip.trip_key,
    actualArrivalAt: isLate ? state.confirmedArrival.at : null,
  };
  const details = {
    callId: call.callId,
    phone: call.phone,
    id: loggedId,
    date: state.confirmedDate,
    station: station.code,
    stopName: station.name,
    line: state.confirmedLine,
    time: state.confirmedTime,
    tripKey: state.confirmedTripKey,
    directionId: trip.direction_id,
    plannedDeparture: trip.origin_departure_at,
    // Set only when the schedule of another date (same weekday) was used
    scheduleDate: trip.schedule_date,
    reason: reason.code,
    reasonDescription: reason.description,
    ...extra,
  };
  const prefetched = state.tripStops;

  let response;
  try {
    const stops = await tripStopsFor(call.callId, prefetched, trip, station.code);
    const saved = await submitIvrComplaint({
      ...complaint,
      originStop: stops.origin,
      destinationStop: stops.destination,
      plannedArrivalAt: isLate ? stops.plannedAtStop : null,
    });
    log('details_received', {
      ...details,
      complaintId: saved.complaintId,
      created: saved.created,
      userCreated: saved.userCreated,
    });
    // Open admin dashboards get the new complaint. Not awaited: never delays the caller.
    if (saved.created) publishComplaintCreated(saved.complaintId);
    response = messageAndHangup(ivrMessages.detailsReceived);
  } catch (err) {
    // err.details may hold row values (personal data): only the message and the code
    log('complaint_save_failed', {
      callId: call.callId,
      id: loggedId,
      reason: err.message,
      code: err.details?.code,
    });
    response = messageAndHangup(ivrMessages.saveFailed);
  }

  // Keep only the answer (no personal data) until the TTL expires, for repeated requests
  callState.clearCall(call.callId);
  callState.updateCall(call.callId, { stage: STAGE_DONE, finalResponse: response });
  return response;
};

// Last step: store the complaint, thank the caller (or say it failed), hang up.
// A request repeated by Yemot while storing (stage "done") waits for the same answer.
const finishCall = (call, state, extra = {}) => {
  const finishing = saveComplaint(call, state, extra);
  callState.updateCall(call.callId, { stage: STAGE_DONE, finalResponse: finishing });
  return finishing;
};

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

// Logs the confirmed ID (the user is looked up / created when the complaint is stored)
const onConfirmedId = async ({ id, call }) => {
  log('id_received', {
    callId: call.callId,
    phone: call.phone,
    apiTime: call.apiTime,
    id: env.LOG_FULL_ID ? id : maskId(id),
  });
};

// Stage "id": validate the keyed ID, then ask for confirmation
const handleIdEntry = (call) => {
  if (call.id === undefined) return askForId(ivrMessages.enterId);

  const result = validateIsraeliId(call.id);

  if (result.valid) {
    callState.updateCall(call.callId, {
      stage: STAGE_CONFIRM,
      pendingId: result.id,
      keyedId: call.id.trim(),
    });
    log('id_pending_confirmation', { callId: call.callId });
    return askToConfirm(call.id.trim());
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
    callState.clearCall(call.callId);
    return messageAndHangup(ivrMessages.tooManyAttempts);
  }

  return askForId([...ivrMessages.invalidId, ...ivrMessages.enterId]);
};

// Stage "confirm": 1 = accept and ask for the date, 2 = key the ID again
const handleConfirmation = async (call, state) => {
  if (call.confirm === CONFIRM_YES) {
    await onConfirmedId({ id: state.pendingId, call });
    callState.updateCall(call.callId, {
      stage: STAGE_DATE,
      confirmedId: state.pendingId, // kept for the next steps (complaint record)
      pendingId: undefined,
      keyedId: undefined,
    });
    return askForDate();
  }

  if (call.confirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, { stage: STAGE_ID, pendingId: undefined, keyedId: undefined });
    log('id_change_requested', { callId: call.callId });
    return askForId(ivrMessages.reenterId);
  }

  // Missing or unexpected key: ask again
  return askToConfirm(state.keyedId);
};

// Stage "date": validate DDMM (last 30 days), play it back, ask to confirm
const handleDate = (call) => {
  if (!call.date) return askForDate();

  const result = validateIncidentDate(call.date);
  if (!result.valid) {
    log('invalid_date', { callId: call.callId, reason: result.reason });
    const message =
      result.reason === 'out_of_range' ? ivrMessages.dateOutOfRange : ivrMessages.invalidDate;
    return askForDate([...message, ...ivrMessages.reenterDate]);
  }

  callState.updateCall(call.callId, { stage: STAGE_DATE_CONFIRM, pendingDate: result });
  log('date_pending_confirmation', { callId: call.callId, date: result.date });
  return askToConfirmDate(formatHebrewDate(result));
};

// Stage "date_confirm": 1 = accept and ask for the station, 2 = key the date again
const handleDateConfirmation = (call, state) => {
  if (call.dateConfirm === CONFIRM_YES) {
    // Read before updateCall: it mutates this same state object
    const { date } = state.pendingDate;
    callState.updateCall(call.callId, {
      stage: STAGE_STATION,
      confirmedDate: date,
      pendingDate: undefined,
    });
    log('date_confirmed', { callId: call.callId, date });
    return askForStation();
  }

  if (call.dateConfirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, { stage: STAGE_DATE, pendingDate: undefined });
    log('date_change_requested', { callId: call.callId });
    return askForDate(ivrMessages.reenterDate);
  }

  // Missing or unexpected key: ask again
  return askToConfirmDate(formatHebrewDate(state.pendingDate));
};

// Stage "station": validate the number, look up the stop name, ask to confirm it
const handleStation = async (call) => {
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

  callState.updateCall(call.callId, {
    stage: STAGE_STATION_CONFIRM,
    pendingStation: { code: stopCode, name: stopName },
  });
  log('station_pending_confirmation', { callId: call.callId, station: stopCode, stopName });
  return askToConfirmStation(stopName);
};

// Stage "station_confirm": 1 = accept and ask for the line, 2 = key the station again
const handleStationConfirmation = (call, state) => {
  if (call.stationConfirm === CONFIRM_YES) {
    // Read before updateCall: it mutates this same state object
    const station = state.pendingStation;
    callState.updateCall(call.callId, {
      stage: STAGE_LINE,
      confirmedStation: station,
      pendingStation: undefined,
    });
    log('station_confirmed', { callId: call.callId, station: station.code });
    return askForLine();
  }

  if (call.stationConfirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, { stage: STAGE_STATION, pendingStation: undefined });
    log('station_change_requested', { callId: call.callId });
    return askForStation(ivrMessages.reenterStation);
  }

  // Missing or unexpected key: ask again
  return askToConfirmStation(state.pendingStation.name);
};

// Stage "line": validate the number and check the line stops at the confirmed station
const handleLine = async (call, state) => {
  if (!call.line) return askForLine();

  if (!LINE_PATTERN.test(call.line) || Number(call.line) === 0) {
    log('invalid_line', { callId: call.callId, inputLength: call.line.length });
    return askForLine([...ivrMessages.invalidLine, ...ivrMessages.reenterLine]);
  }
  const line = String(Number(call.line)); // "048" -> "48", as stored in route_short_name

  const { code: stationCode, name: stopName } = state.confirmedStation;
  const routes = await getLineRoutesAtStop(line, stationCode);
  if (routes.length === 0) {
    log('line_not_at_station', { callId: call.callId, line, station: stationCode });
    return askForLine([
      ...ivrMessages.lineNotAtStation(line, stopName),
      ...ivrMessages.reenterLine,
    ]);
  }

  // Origin / destination of the line at this station, for the "no trip" message.
  // null when its routes there do not share one pair (several directions).
  const ends = [...new Set(routes.map((r) => JSON.stringify(routeEnds(r.longName))))];
  callState.updateCall(call.callId, {
    stage: STAGE_LINE_CONFIRM,
    pendingLine: line,
    pendingLineEnds: ends.length === 1 ? JSON.parse(ends[0]) : null,
  });
  log('line_pending_confirmation', { callId: call.callId, line, station: stationCode });
  return askToConfirmLine(line);
};

// Stage "line_confirm": 1 = ask for the departure time, 2 = key the line again
const handleLineConfirmation = (call, state) => {
  if (call.lineConfirm === CONFIRM_YES) {
    // Read before updateCall: it mutates this same state object
    const { pendingLine: line, pendingLineEnds: lineEnds } = state;
    callState.updateCall(call.callId, {
      stage: STAGE_TIME,
      confirmedLine: line,
      confirmedLineEnds: lineEnds,
      pendingLine: undefined,
      pendingLineEnds: undefined,
    });
    log('line_confirmed', { callId: call.callId, line });
    return askForTime();
  }

  if (call.lineConfirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, {
      stage: STAGE_LINE,
      pendingLine: undefined,
      pendingLineEnds: undefined,
    });
    log('line_change_requested', { callId: call.callId });
    return askForLine(ivrMessages.reenterLine);
  }

  // Missing or unexpected key: ask again
  return askToConfirmLine(state.pendingLine);
};

// Stage "time": normalize the keyed time, reject the future, then require a planned trip
// of the confirmed line that stops at the confirmed station and left its origin at that
// time (+/- TIME_TOLERANCE_MIN) on the incident date
const handleTime = async (call, state) => {
  if (!call.time) return askForTime();

  const parsed = parseDepartureTime(call.time);
  if (!parsed.valid) {
    log('invalid_time', { callId: call.callId, reason: parsed.reason });
    return askForTime([...ivrMessages.invalidTime, ...ivrMessages.reenterTime]);
  }
  const { time } = parsed;

  const searchWindow = departureWindow(state.confirmedDate, time);
  if (searchWindow.inFuture) {
    log('time_in_future', { callId: call.callId, at: searchWindow.at });
    return askForTime([...ivrMessages.timeInFuture, ...ivrMessages.reenterTime]);
  }

  const line = state.confirmedLine;
  const stationCode = state.confirmedStation.code;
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
    const covered = await isScheduleDateCovered(state.confirmedDate);
    const scheduleDate = covered ? null : await findSameWeekdayScheduleDate(state.confirmedDate);
    if (scheduleDate) {
      const shiftDays = daysBetween(scheduleDate, state.confirmedDate);
      trips = (await search(shiftDays)).map((t) => ({
        ...t,
        origin_departure_at: shiftLocal(t.origin_departure_at, shiftDays),
        schedule_date: scheduleDate,
        schedule_shift_days: shiftDays,
      }));
      log('schedule_substituted', {
        callId: call.callId,
        date: state.confirmedDate,
        scheduleDate,
        tripsFound: trips.length,
      });
    }

    if (trips.length === 0) {
      const checked = covered || Boolean(scheduleDate);
      log(checked ? 'no_trip_at_time' : 'schedule_not_covered', {
        callId: call.callId,
        line,
        station: stationCode,
        at: searchWindow.at,
        ...(scheduleDate ? { scheduleDate } : {}),
      });
      if (!checked) {
        // No history for that date and no same-weekday substitute: keying another time
        // cannot help, so apologize and hang up (no complaint is stored)
        callState.clearCall(call.callId);
        return messageAndHangup(ivrMessages.scheduleUnavailable);
      }
      return askForTime([
        ...ivrMessages.noTripAtTime(line, state.confirmedLineEnds, time),
        ...ivrMessages.reenterTime,
      ]);
    }
  }

  const candidates = closestTripPerDirection(trips, searchWindow.at);
  if (candidates.length > 1) {
    callState.updateCall(call.callId, {
      stage: STAGE_DIRECTION,
      pendingTime: { time, candidates },
    });
    log('time_direction_ambiguous', { callId: call.callId, line, directions: candidates.length });
    return askForDirection(candidates);
  }

  const pendingTime = { time, trip: candidates[0] };
  callState.updateCall(call.callId, { stage: STAGE_TIME_CONFIRM, pendingTime });
  log('time_pending_confirmation', { callId: call.callId, time, tripKey: candidates[0].trip_key });
  return askToConfirmTime(pendingTime);
};

// Stage "direction": the caller picks one of the trips that left at that time
const handleDirection = (call, state) => {
  const { time, candidates } = state.pendingTime;
  const trip = candidates[Number(call.direction) - 1];
  if (!/^\d$/.test(call.direction ?? '') || !trip) return askForDirection(candidates);

  const pendingTime = { time, trip };
  callState.updateCall(call.callId, { stage: STAGE_TIME_CONFIRM, pendingTime });
  log('time_pending_confirmation', { callId: call.callId, time, tripKey: trip.trip_key });
  return askToConfirmTime(pendingTime);
};

// Stage "time_confirm": 1 = keep time + trip, ask for the reason; 2 = key the time again
const handleTimeConfirmation = async (call, state) => {
  if (call.timeConfirm === CONFIRM_YES) {
    // Read before updateCall: it mutates this same state object
    const { time, trip } = state.pendingTime;
    // Kept in the state for the next steps (complaint record)
    callState.updateCall(call.callId, {
      stage: STAGE_REASON,
      confirmedTime: time,
      confirmedTripKey: trip.trip_key,
      confirmedTrip: trip,
      tripStops: prefetchTripStops(trip, state.confirmedStation.code),
      pendingTime: undefined,
    });
    log('time_confirmed', { callId: call.callId, time, tripKey: trip.trip_key });
    return promptForReason(call.callId);
  }

  if (call.timeConfirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, { stage: STAGE_TIME, pendingTime: undefined });
    log('time_change_requested', { callId: call.callId });
    return askForTime(ivrMessages.reenterTime);
  }

  // Missing or unexpected key: ask again
  return askToConfirmTime(state.pendingTime);
};

// Stage "reason": the code must be one of the reasons the caller just heard (kept in the state;
// read again only when the state has no list, e.g. after a server restart)
const handleReason = async (call, state) => {
  if (!call.reason) return promptForReason(call.callId);

  const reasons = state.reasonList ?? (await getActiveReasons());
  const reason = REASON_PATTERN.test(call.reason)
    ? reasons.find((r) => r.code === Number(call.reason))
    : undefined;

  if (!reason) {
    log('invalid_reason', { callId: call.callId, inputLength: call.reason.length });
    return promptForReason(call.callId, [...ivrMessages.invalidReason, ...ivrMessages.reenterReason]);
  }

  callState.updateCall(call.callId, { stage: STAGE_REASON_CONFIRM, pendingReason: reason });
  log('reason_pending_confirmation', { callId: call.callId, reason: reason.code });
  return askToConfirmReason(reason);
};

// Stage "reason_confirm": 1 = late departure -> ask for the arrival time, other reasons -> store
// the complaint, thank, hang up; 2 = key the reason again
const handleReasonConfirmation = async (call, state) => {
  if (call.reasonConfirm === CONFIRM_YES) {
    const reason = state.pendingReason;
    // Kept in the state for the next steps (complaint record)
    callState.updateCall(call.callId, { confirmedReason: reason, pendingReason: undefined });

    if (reason.code === LATE_DEPARTURE_REASON_ID) {
      callState.updateCall(call.callId, { stage: STAGE_ARRIVAL });
      log('reason_confirmed', { callId: call.callId, reason: reason.code });
      return askForArrival();
    }
    return finishCall(call, state);
  }

  if (call.reasonConfirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, { stage: STAGE_REASON, pendingReason: undefined });
    log('reason_change_requested', { callId: call.callId });
    return promptForReason(call.callId, ivrMessages.reenterReason);
  }

  // Missing or unexpected key: ask again
  return askToConfirmReason(state.pendingReason);
};

// Stage "arrival": format and "not in the future" only. No schedule lookup during the call
// (the planned arrival at the station is not computed here).
const handleArrival = (call, state) => {
  if (!call.arrival) return askForArrival();

  const parsed = parseDepartureTime(call.arrival);
  if (!parsed.valid) {
    log('invalid_arrival', { callId: call.callId, reason: parsed.reason });
    return askForArrival([...ivrMessages.invalidArrival, ...ivrMessages.reenterArrival]);
  }

  const { at, inFuture } = arrivalDateTime(state.confirmedTrip.origin_departure_at, parsed.time);
  if (inFuture) {
    log('arrival_in_future', { callId: call.callId, at });
    return askForArrival([...ivrMessages.arrivalInFuture, ...ivrMessages.reenterArrival]);
  }

  const pendingArrival = { time: parsed.time, at };
  callState.updateCall(call.callId, { stage: STAGE_ARRIVAL_CONFIRM, pendingArrival });
  log('arrival_pending_confirmation', { callId: call.callId, at });
  return askToConfirmArrival(pendingArrival);
};

// Stage "arrival_confirm": 1 = store the complaint, thank, hang up; 2 = key the arrival time again
const handleArrivalConfirmation = (call, state) => {
  if (call.arrivalConfirm === CONFIRM_YES) {
    const arrival = state.pendingArrival;
    // Kept in the state for the next steps (complaint record)
    callState.updateCall(call.callId, { confirmedArrival: arrival, pendingArrival: undefined });
    return finishCall(call, state, { actualArrival: arrival.at });
  }

  if (call.arrivalConfirm === CONFIRM_CHANGE) {
    callState.updateCall(call.callId, { stage: STAGE_ARRIVAL, pendingArrival: undefined });
    log('arrival_change_requested', { callId: call.callId });
    return askForArrival(ivrMessages.reenterArrival);
  }

  // Missing or unexpected key: ask again
  return askToConfirmArrival(state.pendingArrival);
};

/**
 * Call flow. Input: normalized call params. Output: Yemot response body.
 *   hangup                  -> clear state, empty answer
 *   stage done              -> the same final answer again (Yemot repeated the request)
 *   hidden / invalid phone  -> "cannot complain from a hidden number", hang up
 *   new call                -> keep the phone and the dial time, welcome + read ID
 *   stage id, valid ID      -> play the ID back, ask 1 (confirm) / 2 (change)
 *   stage id, invalid ID    -> retry (goodbye after IVR_MAX_ATTEMPTS failures, when > 0)
 *   stage confirm, 1        -> log ID, ask for the incident date (DDMM)
 *   stage confirm, 2        -> read ID again
 *   stage date              -> validate (last 30 days), play it, ask 1 / 2
 *                              (invalid or out of range -> ask again)
 *   stage date_confirm, 1   -> ask for the station number
 *   stage date_confirm, 2   -> read date again
 *   stage station           -> validate, look up the stop name, play it, ask 1 / 2
 *                              (invalid or unknown number -> ask again)
 *   stage station_confirm, 1 -> ask for the line number
 *   stage station_confirm, 2 -> read station again
 *   stage line              -> validate, check the line stops at the station, play it, ask 1 / 2
 *                              (invalid number or line not at the station -> ask again)
 *   stage line_confirm, 1   -> ask for the planned departure time from the origin stop
 *   stage line_confirm, 2   -> read line again
 *   stage time              -> normalize to HH:MM, reject the future, find a planned trip
 *                              (line + station + date, origin departure +/- 2 min)
 *                              (invalid, future, no trip or no schedule data -> ask again)
 *                              one direction -> play it, ask 1 / 2; several -> stage direction
 *   stage direction         -> caller picks the destination, then play it, ask 1 / 2
 *   stage time_confirm, 1   -> start reading the trip's origin / destination / planned time at the
 *                              station (not awaited), read the active reasons, ask for a reason code
 *   stage time_confirm, 2   -> read time again
 *   stage reason            -> code must be an active reason, play its description, ask 1 / 2
 *                              (invalid or unknown code -> say so, read the list again)
 *   stage reason_confirm, 1 -> reason 2 (late departure): ask for the arrival time at the station
 *                              other reasons: store user + complaint, thank you, hang up
 *                              (storing failed -> "could not store", hang up)
 *   stage reason_confirm, 2 -> read the list and the reason again
 *   stage arrival           -> normalize to HH:MM, put it on the departure date (next day when
 *                              more than 12 h earlier than the departure), reject the future,
 *                              play it, ask 1 / 2 (no schedule lookup)
 *   stage arrival_confirm, 1 -> store user + complaint with both arrival times, thank you, hang up
 *   stage arrival_confirm, 2 -> read the arrival time again
 */
export const handleIvrRequest = async (call) => {
  if (call.hangup) {
    if (call.callId) callState.clearCall(call.callId);
    log('hangup', { callId: call.callId });
    return emptyResponse();
  }

  if (!call.callId) {
    // Without ApiCallId the call state cannot be tracked
    log('missing_call_id', { phone: call.phone });
    return messageAndHangup(ivrMessages.error);
  }

  const state = callState.getCall(call.callId);

  if (state?.stage === STAGE_DONE) return state.finalResponse;

  // First request of the call (or the state was lost): the complaint needs the caller's
  // phone, so hidden / unrecognized numbers are stopped before anything is keyed
  if (!state?.callerPhone) {
    const callerPhone = normalizeCallerPhone(call.phone);
    if (!callerPhone) {
      log('phone_not_identified', { callId: call.callId, phoneLength: call.phone?.length ?? 0 });
      callState.clearCall(call.callId);
      return messageAndHangup(ivrMessages.phoneNotIdentified);
    }
    callState.updateCall(call.callId, { callerPhone, submittedAt: callStartTime(call.apiTime) });
  }

  if (state?.stage === STAGE_CONFIRM) return handleConfirmation(call, state);
  if (state?.stage === STAGE_DATE) return handleDate(call);
  if (state?.stage === STAGE_DATE_CONFIRM) return handleDateConfirmation(call, state);
  if (state?.stage === STAGE_STATION) return handleStation(call);
  if (state?.stage === STAGE_STATION_CONFIRM) return handleStationConfirmation(call, state);
  if (state?.stage === STAGE_LINE) return handleLine(call, state);
  if (state?.stage === STAGE_LINE_CONFIRM) return handleLineConfirmation(call, state);
  if (state?.stage === STAGE_TIME) return handleTime(call, state);
  if (state?.stage === STAGE_DIRECTION) return handleDirection(call, state);
  if (state?.stage === STAGE_TIME_CONFIRM) return handleTimeConfirmation(call, state);
  if (state?.stage === STAGE_REASON) return handleReason(call, state);
  if (state?.stage === STAGE_REASON_CONFIRM) return handleReasonConfirmation(call, state);
  if (state?.stage === STAGE_ARRIVAL) return handleArrival(call, state);
  if (state?.stage === STAGE_ARRIVAL_CONFIRM) return handleArrivalConfirmation(call, state);

  if (!state && call.id === undefined) {
    callState.updateCall(call.callId, { stage: STAGE_ID });
    log('call_started', { callId: call.callId, phone: call.phone });
    return askForId([...ivrMessages.welcome, ...ivrMessages.enterId]);
  }

  // Stage "id" (also used when the state was lost, e.g. after a server restart)
  return handleIdEntry(call);
};

// Response used when anything unexpected fails
export const errorResponse = () => messageAndHangup(ivrMessages.error);
