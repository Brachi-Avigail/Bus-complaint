-- Undoes db/admin.sql. DELETES ALL ADMINS (nobody can sign in to the dashboard afterwards).
-- Run: npm run db:admin:rollback -- --yes
-- Not undone: complaints.caller_phone (created by db/complaints.sql).
DROP FUNCTION IF EXISTS public.admin_search_complaints(text, text, time, time, text, text, date, date, date, date,
  smallint, bigint, bigint, text, text, integer, integer, text);
DROP FUNCTION IF EXISTS public.admin_search_complaints(text, text, time, time, text, text, date, date, date, date,
  smallint, bigint, bigint, text, text, integer, integer);
DROP FUNCTION IF EXISTS public.admin_complaint_filter_options();
DROP TABLE IF EXISTS public.admins;
