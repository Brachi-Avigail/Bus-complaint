-- Complaint reasons and complaints.
-- Safe to run repeatedly: npm run db:complaints (or once in the Supabase SQL editor).
-- Rollback: db/complaints_rollback.sql (npm run db:complaints:rollback -- --yes).
--
-- No foreign keys to gtfs_* tables: they are dropped and recreated on every GTFS import,
-- and GTFS ids change between feeds. Stop codes, stop names, line number and operator
-- are copied into the complaint instead.
--
-- Stops of a complaint:
--   waiting stop      the stop the caller keyed (where they waited)
--   origin stop       first stop of the trip (stop_sequence 1), from the MOT data
--   destination stop  last stop of the trip, from the MOT data
-- Origin and destination may be the same stop (circular lines).
--
-- Times of the trip (planned_*, actual_*) are local Israel time (timestamp without
-- time zone), like the hist_* functions in db/gtfs_history.sql.

-- public.users is not created here (see README). Only its phone check is changed:
-- 9 digits (landline, e.g. 021234567) or 10 digits (mobile), always with a leading 0.
-- Same rule as src/schemas/user.schema.js. Fails (and changes nothing) if an existing
-- phone does not match; check first: SELECT count(*) FROM public.users WHERE phone !~ '^0[0-9]{8,9}$';
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_phone_check;
ALTER TABLE public.users ADD CONSTRAINT users_phone_check CHECK ((phone)::text ~ '^0[0-9]{8,9}$');

CREATE TABLE IF NOT EXISTS public.complaint_reasons (
  reason_id    smallint PRIMARY KEY,           -- fixed code, also usable as an IVR key
  description  text     NOT NULL UNIQUE,
  is_active    boolean  NOT NULL DEFAULT true  -- false = no longer offered; old complaints keep it
);

CREATE TABLE IF NOT EXISTS public.complaints (
  complaint_id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id                bigint      NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  submitted_at           timestamptz NOT NULL DEFAULT now(),
  incident_date          date        NOT NULL,
  line_number            text        NOT NULL,   -- route_short_name, e.g. '480'
  waiting_stop_code      integer     NOT NULL CHECK (waiting_stop_code > 0),
  waiting_stop_name      text        NOT NULL,
  origin_stop_code       integer     NOT NULL CHECK (origin_stop_code > 0),
  origin_stop_name       text        NOT NULL,
  destination_stop_code  integer     NOT NULL CHECK (destination_stop_code > 0),
  destination_stop_name  text        NOT NULL,
  reason_id              smallint    NOT NULL REFERENCES public.complaint_reasons (reason_id) ON DELETE RESTRICT,
  agency_name            text        NOT NULL,
  planned_departure_at   timestamp   NOT NULL,   -- planned departure from the origin stop
  route_desc             text,                   -- MOT line id 'license-direction-alternative'
  hist_trip_key          integer,                -- hist_trips.trip_key; no FK (history is pruned)
  planned_arrival_at     timestamp,              -- planned arrival at the waiting stop (reason 2 only)
  actual_arrival_at      timestamp,              -- actual arrival at the waiting stop (reason 2 only)
  status                 text        NOT NULL DEFAULT 'new'
                                     CHECK (status IN ('new', 'in_progress', 'resolved', 'rejected')),
  updated_at             timestamptz,            -- NULL until the first UPDATE (trigger below)
  call_id                text        UNIQUE,     -- Yemot ApiCallId: one complaint per call

  CONSTRAINT complaints_incident_not_future
    CHECK (incident_date <= (submitted_at AT TIME ZONE 'Asia/Jerusalem')::date),
  -- Reason 2 ('יציאה מאוחרת'): both arrival times required. Other reasons: both empty.
  CONSTRAINT complaints_arrival_times_by_reason
    CHECK (CASE WHEN reason_id = 2
                THEN planned_arrival_at IS NOT NULL AND actual_arrival_at IS NOT NULL
                ELSE planned_arrival_at IS NULL AND actual_arrival_at IS NULL
           END)
);

-- Phone the complaint was filed from (Yemot ApiPhone, normalized). users.phone keeps the
-- phone of the user's first call and is not changed later, so each complaint stores its own.
-- NULL for complaints stored before this column existed.
ALTER TABLE public.complaints ADD COLUMN IF NOT EXISTS caller_phone text;
ALTER TABLE public.complaints DROP CONSTRAINT IF EXISTS complaints_caller_phone_check;
ALTER TABLE public.complaints ADD CONSTRAINT complaints_caller_phone_check
  CHECK (caller_phone IS NULL OR caller_phone ~ '^0[0-9]{8,9}$');

-- How the complaint was filed: 'confirmed' = the caller pressed 1 in the IVR summary;
-- 'hangup' = the caller heard the summary (every value complete and valid) but the call
-- ended without 1, and the last summarized set was stored. Existing rows become 'confirmed'.
ALTER TABLE public.complaints ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'confirmed';
ALTER TABLE public.complaints DROP CONSTRAINT IF EXISTS complaints_source_check;
ALTER TABLE public.complaints ADD CONSTRAINT complaints_source_check
  CHECK (source IN ('confirmed', 'hangup'));

-- Tables created by the first version: updated_at was NOT NULL DEFAULT now()
ALTER TABLE public.complaints
  ALTER COLUMN updated_at DROP NOT NULL,
  ALTER COLUMN updated_at DROP DEFAULT;

-- Initial reasons. Re-running adds nothing: an existing code or description is skipped,
-- and rows changed by hand (description, is_active) are left as they are.
-- Code 2 is used by the check complaints_arrival_times_by_reason on public.complaints.
INSERT INTO public.complaint_reasons (reason_id, description) VALUES
  (1, 'אי יציאה'),
  (2, 'יציאה מאוחרת'),
  (3, 'דילוג על תחנה')
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS complaints_user_submitted_idx ON public.complaints (user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS complaints_reason_idx         ON public.complaints (reason_id);
CREATE INDEX IF NOT EXISTS complaints_incident_line_idx  ON public.complaints (incident_date, line_number);

-- updated_at follows every UPDATE
CREATE OR REPLACE FUNCTION public.complaints_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER complaints_set_updated_at
  BEFORE UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.complaints_set_updated_at();

-- Stores the complaint of one IVR call, in one transaction (a function call is atomic):
--   1. call_id already stored (Yemot resent the last request) -> returns it, created = false
--   2. user by tz; a new tz is created as 'ישראל' 'ישראלי' with the caller's phone
--      (the phone of an existing user is not changed)
--   3. inserts the complaint (status 'new', updated_at NULL, caller_phone = p_phone,
--      source = p_source: 'confirmed' or 'hangup')
-- Any failure (e.g. a check constraint) rolls back both the user and the complaint.
-- ON CONFLICT covers two requests of the same call / the same tz at the same moment.
-- SECURITY INVOKER: runs with the caller's (service_role) rights on users and complaints.
-- The version without p_source is dropped first (a new argument would add an overload).
DROP FUNCTION IF EXISTS public.ivr_submit_complaint(text, text, text, timestamptz, date, text, integer, text,
  integer, text, integer, text, smallint, text, timestamp, text, integer, timestamp, timestamp);
CREATE OR REPLACE FUNCTION public.ivr_submit_complaint(
  p_call_id                text,
  p_tz                     text,
  p_phone                  text,
  p_submitted_at           timestamptz,
  p_incident_date          date,
  p_line_number            text,
  p_waiting_stop_code      integer,
  p_waiting_stop_name      text,
  p_origin_stop_code       integer,
  p_origin_stop_name       text,
  p_destination_stop_code  integer,
  p_destination_stop_name  text,
  p_reason_id              smallint,
  p_agency_name            text,
  p_planned_departure_at   timestamp,
  p_route_desc             text,
  p_hist_trip_key          integer,
  p_planned_arrival_at     timestamp,
  p_actual_arrival_at      timestamp,
  p_source                 text DEFAULT 'confirmed'
)
RETURNS TABLE (complaint_id bigint, created boolean, user_created boolean)
LANGUAGE plpgsql
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_user_id       public.users.id%TYPE;
  v_complaint_id  bigint;
BEGIN
  SELECT c.complaint_id INTO v_complaint_id FROM complaints c WHERE c.call_id = p_call_id;
  IF v_complaint_id IS NOT NULL THEN
    RETURN QUERY SELECT v_complaint_id, false, false;
    RETURN;
  END IF;

  INSERT INTO users AS u (tz, phone, first_name, last_name)
  VALUES (p_tz, p_phone, 'ישראל', 'ישראלי')
  ON CONFLICT (tz) DO NOTHING
  RETURNING u.id INTO v_user_id;
  user_created := v_user_id IS NOT NULL;
  IF v_user_id IS NULL THEN
    SELECT u.id INTO v_user_id FROM users u WHERE u.tz = p_tz;
  END IF;

  INSERT INTO complaints AS c (
    user_id, submitted_at, incident_date, line_number,
    waiting_stop_code, waiting_stop_name, origin_stop_code, origin_stop_name,
    destination_stop_code, destination_stop_name, reason_id, agency_name,
    planned_departure_at, route_desc, hist_trip_key, planned_arrival_at, actual_arrival_at,
    call_id, caller_phone, source
  ) VALUES (
    v_user_id, COALESCE(p_submitted_at, now()), p_incident_date, p_line_number,
    p_waiting_stop_code, p_waiting_stop_name, p_origin_stop_code, p_origin_stop_name,
    p_destination_stop_code, p_destination_stop_name, p_reason_id, p_agency_name,
    p_planned_departure_at, p_route_desc, p_hist_trip_key, p_planned_arrival_at, p_actual_arrival_at,
    p_call_id, p_phone, COALESCE(p_source, 'confirmed')
  )
  ON CONFLICT (call_id) DO NOTHING
  RETURNING c.complaint_id INTO v_complaint_id;

  IF v_complaint_id IS NULL THEN
    -- A parallel request of the same call stored it first
    SELECT c.complaint_id INTO v_complaint_id FROM complaints c WHERE c.call_id = p_call_id;
    RETURN QUERY SELECT v_complaint_id, false, user_created;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_complaint_id, true, user_created;
END $$;

-- Access: RLS on, no policies. Only the server key (service_role) may read / write.
ALTER TABLE public.complaint_reasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints        ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON FUNCTION public.complaints_set_updated_at() FROM PUBLIC;

-- The privileges of public.users are not changed here (the /api/users routes use them).
-- ivr_submit_complaint needs SELECT, INSERT on public.users for service_role
-- (Supabase grants it by default; see the manual checks in the README).
DO $$
DECLARE
  submit_fn text := 'public.ivr_submit_complaint(text, text, text, timestamptz, date, text, integer, text, '
                    'integer, text, integer, text, smallint, text, timestamp, text, integer, timestamp, timestamp, text)';
BEGIN
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', submit_fn);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.complaint_reasons, public.complaints FROM anon, authenticated;
    REVOKE ALL ON FUNCTION public.complaints_set_updated_at() FROM anon, authenticated;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', submit_fn);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.complaint_reasons, public.complaints FROM service_role;
    GRANT SELECT ON public.complaint_reasons TO service_role;
    GRANT SELECT, INSERT, UPDATE ON public.complaints TO service_role;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', submit_fn);
  END IF;
END $$;
