-- Admin dashboard: admins table and the read functions used by /api/complaints.
-- Safe to run repeatedly: npm run db:admin (or once in the Supabase SQL editor).
-- Run db/complaints.sql first (it creates complaints.caller_phone and channel, used below).
-- Rollback: db/admin_rollback.sql (npm run db:admin:rollback -- --yes).
--
-- The functions read only public.complaints, public.users and public.complaint_reasons.

-- ---------------------------------------------------------------------------
-- Admins. No sign-up screen: rows are added with `npm run create-admin`.
-- username is stored trimmed and Unicode-normalized (NFC) by the server.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admins (
  id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       text        NOT NULL UNIQUE
                             CHECK (username = btrim(username) AND char_length(username) BETWEEN 1 AND 100),
  password_hash  text        NOT NULL,   -- bcrypt
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- admin_search_complaints: one page of complaints + total + count per reason.
-- All filters are optional (NULL = no filter) and combined with AND.
--   p_departure_from / p_departure_to  planned departure time of day, minute precision.
--                                      from > to = a range over midnight (22:00 - 02:00).
--   p_customer_id                      digits contained in users.tz (partial match)
--   p_customer_phone                   digits contained in users.phone or complaints.caller_phone
--   p_submitted_from / _to             Israel local date of submitted_at
--   p_complaint_id                     one complaint (live updates)
--   p_after_id                         complaints with a larger id (catch-up after a lost connection)
--   p_sort                             key from the list below; unknown -> submittedAt
--   p_limit                            NULL = every row (export)
--   p_channel                          'ivr' or 'web'
-- The version without p_channel is dropped first (a new argument would add an overload).
-- An older server keeps working: it passes arguments by name, and p_channel has a default.
-- Times are returned as Israel local time 'YYYY-MM-DDTHH:MI:SS' (no time zone).
-- total and stats cover all filtered rows, not only the page.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_search_complaints(text, text, time, time, text, text, date, date, date, date,
  smallint, bigint, bigint, text, text, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_search_complaints(
  p_line            text     DEFAULT NULL,
  p_operator        text     DEFAULT NULL,
  p_departure_from  time     DEFAULT NULL,
  p_departure_to    time     DEFAULT NULL,
  p_customer_id     text     DEFAULT NULL,
  p_customer_phone  text     DEFAULT NULL,
  p_problem_from    date     DEFAULT NULL,
  p_problem_to      date     DEFAULT NULL,
  p_submitted_from  date     DEFAULT NULL,
  p_submitted_to    date     DEFAULT NULL,
  p_reason_id       smallint DEFAULT NULL,
  p_complaint_id    bigint   DEFAULT NULL,
  p_after_id        bigint   DEFAULT NULL,
  p_sort            text     DEFAULT 'submittedAt',
  p_dir             text     DEFAULT 'desc',
  p_limit           integer  DEFAULT 20,
  p_offset          integer  DEFAULT 0,
  p_channel         text     DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_dir    text := CASE WHEN lower(p_dir) = 'asc' THEN 'ASC' ELSE 'DESC' END;
  v_cols   text[];
  v_order  text;
  v_result jsonb;
BEGIN
  -- Whitelist: the ORDER BY text comes only from these constants, never from the caller
  v_cols := CASE p_sort
    WHEN 'customerId'      THEN ARRAY['f.tz']
    WHEN 'customerPhone'   THEN ARRAY['f.phone']
    WHEN 'callerPhone'     THEN ARRAY['f.caller_phone']
    WHEN 'submittedAt'     THEN ARRAY['f.submitted_at']
    WHEN 'incidentDate'    THEN ARRAY['f.incident_date']
    WHEN 'waitingStop'     THEN ARRAY['f.waiting_stop_code']
    WHEN 'line'            THEN ARRAY['f.line_num', 'f.line_number']
    WHEN 'operator'        THEN ARRAY['f.agency_name']
    WHEN 'originStop'      THEN ARRAY['f.origin_stop_code']
    WHEN 'destinationStop' THEN ARRAY['f.destination_stop_code']
    WHEN 'departureTime'   THEN ARRAY['f.departure_time']
    WHEN 'reason'          THEN ARRAY['f.reason_description']
    WHEN 'arrivalTime'     THEN ARRAY['f.arrival_time']
    WHEN 'channel'         THEN ARRAY['f.channel']
    WHEN 'id'              THEN ARRAY[]::text[]
    ELSE ARRAY['f.submitted_at']
  END;
  v_order := array_to_string(
    ARRAY(SELECT col || ' ' || v_dir || ' NULLS LAST' FROM unnest(v_cols || ARRAY['f.complaint_id']) AS col),
    ', ');

  EXECUTE format($q$
    WITH f AS (
      SELECT c.*, u.tz, u.phone, r.description AS reason_description,
             NULLIF(substring(c.line_number FROM '^[0-9]+'), '')::integer AS line_num,
             date_trunc('minute', c.planned_departure_at)::time AS departure_time,
             date_trunc('minute', c.actual_arrival_at)::time   AS arrival_time
      FROM complaints c
      JOIN users u             ON u.id = c.user_id
      JOIN complaint_reasons r ON r.reason_id = c.reason_id
      WHERE ($1 IS NULL OR c.line_number = $1)
        AND ($2 IS NULL OR c.agency_name = $2)
        AND (CASE
               WHEN $3 IS NULL AND $4 IS NULL THEN true
               WHEN $3 IS NULL THEN date_trunc('minute', c.planned_departure_at)::time <= $4
               WHEN $4 IS NULL THEN date_trunc('minute', c.planned_departure_at)::time >= $3
               WHEN $3 <= $4   THEN date_trunc('minute', c.planned_departure_at)::time BETWEEN $3 AND $4
               ELSE date_trunc('minute', c.planned_departure_at)::time >= $3
                 OR date_trunc('minute', c.planned_departure_at)::time <= $4
             END)
        AND ($5 IS NULL OR strpos(u.tz, $5) > 0)
        AND ($6 IS NULL OR strpos(coalesce(u.phone, ''), $6) > 0
                        OR strpos(coalesce(c.caller_phone, ''), $6) > 0)
        AND ($7 IS NULL OR c.incident_date >= $7)
        AND ($8 IS NULL OR c.incident_date <= $8)
        AND ($9  IS NULL OR (c.submitted_at AT TIME ZONE 'Asia/Jerusalem')::date >= $9)
        AND ($10 IS NULL OR (c.submitted_at AT TIME ZONE 'Asia/Jerusalem')::date <= $10)
        AND ($11 IS NULL OR c.reason_id = $11)
        AND ($12 IS NULL OR c.complaint_id = $12)
        AND ($13 IS NULL OR c.complaint_id > $13)
        AND ($16 IS NULL OR c.channel = $16)
    ),
    page AS (
      SELECT f.*, row_number() OVER (ORDER BY %1$s) AS ord
      FROM f
      ORDER BY %1$s
      LIMIT $14 OFFSET $15
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM f),
      'stats', (SELECT coalesce(jsonb_agg(jsonb_build_object('reasonId', s.reason_id, 'count', s.n)
                                          ORDER BY s.reason_id), '[]'::jsonb)
                FROM (SELECT reason_id, count(*) AS n FROM f GROUP BY reason_id) s),
      'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'id',               p.complaint_id,
                 'submittedAt',      to_char(p.submitted_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD"T"HH24:MI:SS'),
                 'incidentDate',     to_char(p.incident_date, 'YYYY-MM-DD'),
                 'customerId',       p.tz,
                 'customerPhone',    p.phone,
                 'callerPhone',      p.caller_phone,
                 'channel',          p.channel,
                 'contactName',      NULLIF(concat_ws(' ', p.contact_first_name, p.contact_last_name), ''),
                 'contactEmail',     p.contact_email,
                 'waitingStop',      jsonb_build_object('code', p.waiting_stop_code, 'name', p.waiting_stop_name),
                 'line',             p.line_number,
                 'operator',         p.agency_name,
                 'originStop',       jsonb_build_object('code', p.origin_stop_code, 'name', p.origin_stop_name),
                 'destinationStop',  jsonb_build_object('code', p.destination_stop_code, 'name', p.destination_stop_name),
                 'plannedDepartureAt', to_char(p.planned_departure_at, 'YYYY-MM-DD"T"HH24:MI:SS'),
                 'reason',           jsonb_build_object('id', p.reason_id, 'description', p.reason_description),
                 'actualArrivalAt',  to_char(p.actual_arrival_at,  'YYYY-MM-DD"T"HH24:MI:SS'),
                 'plannedArrivalAt', to_char(p.planned_arrival_at, 'YYYY-MM-DD"T"HH24:MI:SS')
               ) ORDER BY p.ord), '[]'::jsonb)
               FROM page p)
    )
  $q$, v_order)
  INTO v_result
  USING p_line, p_operator, p_departure_from, p_departure_to, p_customer_id, p_customer_phone,
        p_problem_from, p_problem_to, p_submitted_from, p_submitted_to, p_reason_id,
        p_complaint_id, p_after_id, p_limit, GREATEST(coalesce(p_offset, 0), 0),
        p_channel;

  RETURN v_result;
END $$;

-- Values for the filter lists: lines and operators that appear in complaints, and all reasons
CREATE OR REPLACE FUNCTION public.admin_complaint_filter_options()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'lines', coalesce((
      SELECT jsonb_agg(l.line_number ORDER BY NULLIF(substring(l.line_number FROM '^[0-9]+'), '')::integer NULLS LAST,
                                              l.line_number)
      FROM (SELECT DISTINCT line_number FROM complaints) l), '[]'::jsonb),
    'operators', coalesce((
      SELECT jsonb_agg(o.agency_name ORDER BY o.agency_name)
      FROM (SELECT DISTINCT agency_name FROM complaints) o), '[]'::jsonb),
    'reasons', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', reason_id, 'description', description, 'isActive', is_active)
                       ORDER BY reason_id)
      FROM complaint_reasons), '[]'::jsonb)
  )
$$;

-- Access: RLS on, no policies. Only the server key (service_role) may read / write.
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  search_fn  text := 'public.admin_search_complaints(text, text, time, time, text, text, date, date, date, date, '
                     'smallint, bigint, bigint, text, text, integer, integer, text)';
  options_fn text := 'public.admin_complaint_filter_options()';
BEGIN
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', search_fn);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', options_fn);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.admins FROM anon, authenticated;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', search_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', options_fn);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.admins FROM service_role;
    GRANT SELECT, INSERT ON public.admins TO service_role;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', search_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', options_fn);
  END IF;
END $$;
