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
  updated_at             timestamptz NOT NULL DEFAULT now(),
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

-- Access: RLS on, no policies. Only the server key (service_role) may read / write.
ALTER TABLE public.complaint_reasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints        ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON FUNCTION public.complaints_set_updated_at() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.complaint_reasons, public.complaints FROM anon, authenticated;
    REVOKE ALL ON FUNCTION public.complaints_set_updated_at() FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.complaint_reasons, public.complaints FROM service_role;
    GRANT SELECT ON public.complaint_reasons TO service_role;
    GRANT SELECT, INSERT, UPDATE ON public.complaints TO service_role;
  END IF;
END $$;
