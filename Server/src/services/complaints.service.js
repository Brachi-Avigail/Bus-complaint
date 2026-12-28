import { supabase } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';

/**
 * Stores the complaint of an IVR call and its user in one transaction, via the
 * Postgres function ivr_submit_complaint (db/complaints.sql):
 *   - user found by tz, or created as 'ישראל' 'ישראלי' with the caller's phone
 *   - one complaint per callId: a repeated call returns the stored one (created = false)
 *   - the same complaint from another call (same user, trip, waiting stop and reason) is not
 *     stored: returns the existing one (created = false, duplicate = true)
 * Times: submittedAt is an ISO instant; incidentDate 'YYYY-MM-DD'; the trip times are
 * local Israel time 'YYYY-MM-DDTHH:MM:SS'. plannedArrivalAt / actualArrivalAt: reason 2 only, else null.
 * source: 'confirmed' (key 1 in the summary, the default) or 'hangup' (the call ended after the
 * summary without key 1).
 * @returns {Promise<{ complaintId: number, created: boolean, userCreated: boolean, duplicate: boolean }>}
 * @throws {AppError} 500 on any database error (nothing is stored then).
 *   The message never contains the row values (Postgres puts them in error.details).
 */
export const submitIvrComplaint = (c) =>
  store('ivr_submit_complaint', { ...tripParams(c), p_call_id: c.callId, p_source: c.source ?? 'confirmed' });

/**
 * Stores a complaint of the public web form (SQL submit_complaint), same rules and result as
 * submitIvrComplaint, without a callId. The typed name, phone and email are kept in the
 * complaint; an existing user only gets an email or a name that was missing.
 */
export const submitComplaint = (c) =>
  store('submit_complaint', {
    ...tripParams(c),
    p_channel: c.channel,
    p_call_id: null,
    p_first_name: c.firstName,
    p_last_name: c.lastName,
    p_email: c.email,
  });

// Arguments both functions share. Without submittedAt the database uses the current time.
function tripParams(c) {
  return {
    p_tz: c.tz,
    p_phone: c.phone,
    p_submitted_at: c.submittedAt ?? null,
    p_incident_date: c.incidentDate,
    p_line_number: c.lineNumber,
    p_waiting_stop_code: c.waitingStop.code,
    p_waiting_stop_name: c.waitingStop.name,
    p_origin_stop_code: c.originStop.code,
    p_origin_stop_name: c.originStop.name,
    p_destination_stop_code: c.destinationStop.code,
    p_destination_stop_name: c.destinationStop.name,
    p_reason_id: c.reasonId,
    p_agency_name: c.agencyName,
    p_planned_departure_at: c.plannedDepartureAt,
    p_route_desc: c.routeDesc ?? null,
    p_hist_trip_key: c.histTripKey,
    p_planned_arrival_at: c.plannedArrivalAt ?? null,
    p_actual_arrival_at: c.actualArrivalAt ?? null,
  };
}

async function store(fn, params) {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw new AppError(error.message || 'Database error', 500, { code: error.code });

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.complaint_id) throw new AppError('Complaint was not stored', 500);
  return {
    complaintId: row.complaint_id,
    created: row.created,
    userCreated: row.user_created,
    duplicate: row.duplicate === true,
  };
}

/**
 * Complaints this user already filed (in other calls) about one trip at one waiting stop,
 * one per reason (SQL ivr_find_trip_complaints). Unknown user -> []. Read-only.
 * @returns {Promise<Array<{ reasonId: number, complaintId: number }>>}
 * @throws {AppError} 500 on any database error (the message never contains the row values)
 */
export const findTripComplaints = async (c) => {
  const { data, error } = await supabase.rpc('ivr_find_trip_complaints', {
    p_call_id: c.callId,
    p_tz: c.tz,
    p_incident_date: c.incidentDate,
    p_line_number: c.lineNumber,
    p_planned_departure_at: c.plannedDepartureAt,
    p_origin_stop_code: c.originStop.code,
    p_destination_stop_code: c.destinationStop.code,
    p_waiting_stop_code: c.waitingStop.code,
  });
  if (error) throw new AppError(error.message || 'Database error', 500, { code: error.code });
  return (data ?? []).map((r) => ({ reasonId: r.reason_id, complaintId: r.complaint_id }));
};
