-- Undoes db/complaints.sql. DELETES ALL COMPLAINTS PERMANENTLY.
-- Run: npm run db:complaints:rollback -- --yes
-- Not undone: users_phone_check stays '^0[0-9]{8,9}$' (users created with a 9-digit phone
-- would fail the old 10-digit rule), and the users created by the IVR are kept.
DROP FUNCTION IF EXISTS public.ivr_submit_complaint(text, text, text, timestamptz, date, text, integer, text,
  integer, text, integer, text, smallint, text, timestamp, text, integer, timestamp, timestamp);
DROP TABLE IF EXISTS public.complaints;
DROP TABLE IF EXISTS public.complaint_reasons;
DROP FUNCTION IF EXISTS public.complaints_set_updated_at();
