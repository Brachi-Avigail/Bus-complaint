-- Undoes db/complaints.sql. DELETES ALL COMPLAINTS PERMANENTLY.
-- Run: npm run db:complaints:rollback -- --yes
DROP TABLE IF EXISTS public.complaints;
DROP TABLE IF EXISTS public.complaint_reasons;
DROP FUNCTION IF EXISTS public.complaints_set_updated_at();
