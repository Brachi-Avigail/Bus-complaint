-- Undoes db/complaints.sql. DELETES ALL COMPLAINTS PERMANENTLY.
-- Run: npm run db:complaints:rollback -- --yes
-- Not undone: users_phone_check stays '^0[0-9]{8,9}$' (users created with a 9-digit phone
-- would fail the old 10-digit rule), and the users created by the IVR are kept.
-- Also kept: users.email and the wider name columns (users belong to the /api/users routes too).
-- To undo only the web form, do NOT run this file: the older server works with the newer
-- database, so deploying it (or PUBLIC_FORM_ENABLED=false) is enough.
-- Both versions of the RPC: with p_source (current) and without it (before complaints.source)
DROP FUNCTION IF EXISTS public.ivr_submit_complaint(text, text, text, timestamptz, date, text, integer, text,
  integer, text, integer, text, smallint, text, timestamp, text, integer, timestamp, timestamp, text);
DROP FUNCTION IF EXISTS public.ivr_submit_complaint(text, text, text, timestamptz, date, text, integer, text,
  integer, text, integer, text, smallint, text, timestamp, text, integer, timestamp, timestamp);
DROP FUNCTION IF EXISTS public.submit_complaint(text, text, text, text, timestamptz, date, text, integer, text,
  integer, text, integer, text, smallint, text, timestamp, text, integer, timestamp, timestamp, text, text, text, text);
DROP FUNCTION IF EXISTS public.ivr_find_trip_complaints(text, text, date, text, timestamp, integer, integer, integer);
DROP INDEX IF EXISTS public.complaints_no_duplicates_idx;
DROP TABLE IF EXISTS public.complaints;
DROP TABLE IF EXISTS public.complaint_reasons;
DROP FUNCTION IF EXISTS public.complaints_set_updated_at();
