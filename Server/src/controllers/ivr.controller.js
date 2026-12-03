import * as ivrService from '../services/ivr.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendYemotResponse } from '../utils/yemotResponse.js';

// When a variable is keyed again in the same call, Yemot may send it more than once
// (ID=old&ID=new). Express turns that into an array: the newest value is the last one.
const lastValue = (value) => (Array.isArray(value) ? value[value.length - 1] : value);

const valueCount = (value) => (Array.isArray(value) ? value.length : value === undefined ? 0 : 1);

const asString = (value) => (value === undefined ? undefined : String(lastValue(value)));

// Yemot sends parameters in the query string (GET) or a form body (POST, api_url_post=yes)
const extractIvrParams = (req) => {
  const params = { ...req.query, ...(req.body || {}) };
  const raw = params[ivrService.ID_VAR];

  return {
    callId: asString(params.ApiCallId),
    phone: asString(params.ApiPhone),
    did: asString(params.ApiDID),
    extension: asString(params.ApiExtension),
    // Not "time": that name is the keyed departure time (TIME) below
    apiTime: asString(params.ApiTime),
    // Docs: hangup=yes. ApiHangup=yes accepted as well, just in case.
    hangup: asString(params.hangup) === 'yes' || asString(params.ApiHangup) === 'yes',
    id: asString(raw),
    idValuesReceived: valueCount(raw), // diagnostics only, never the value itself
    confirm: asString(params[ivrService.CONFIRM_VAR]),
    date: asString(params[ivrService.DATE_VAR]),
    dateConfirm: asString(params[ivrService.DATE_CONFIRM_VAR]),
    station: asString(params[ivrService.STATION_VAR]),
    stationConfirm: asString(params[ivrService.STATION_CONFIRM_VAR]),
    line: asString(params[ivrService.LINE_VAR]),
    lineConfirm: asString(params[ivrService.LINE_CONFIRM_VAR]),
    time: asString(params[ivrService.TIME_VAR]),
    direction: asString(params[ivrService.DIRECTION_VAR]),
    timeConfirm: asString(params[ivrService.TIME_CONFIRM_VAR]),
    reason: asString(params[ivrService.REASON_VAR]),
    reasonConfirm: asString(params[ivrService.REASON_CONFIRM_VAR]),
    arrival: asString(params[ivrService.ARRIVAL_VAR]),
    arrivalConfirm: asString(params[ivrService.ARRIVAL_CONFIRM_VAR]),
  };
};

export const handleCall = asyncHandler(async (req, res) => {
  const body = await ivrService.handleIvrRequest(extractIvrParams(req));
  sendYemotResponse(res, body);
});
