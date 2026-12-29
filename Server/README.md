# Bus Complaint Server

REST API built with Node.js (18+), Express and Supabase.

## Architecture

```
route -> (validate middleware) -> controller -> service -> Supabase
```

- **routes/** – URL + HTTP method mapping, attaches validation.
- **controllers/** – reads `req`, writes `res`. No business logic.
- **services/** – all Supabase access. No Express dependency.
- **schemas/** – zod schemas for input validation.
- **middlewares/** – generic validation, 404, central error handler.
- **utils/** – `AppError` (error with `statusCode`) and `asyncHandler`.

## Setup

```bash
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
# edit .env and fill SUPABASE_URL and SUPABASE_KEY
npm run dev               # development (nodemon)
npm start                 # production
```

The server refuses to start if a required environment variable is missing.

## Environment variables

| Name           | Required | Description                                         |
| -------------- | -------- | --------------------------------------------------- |
| `PORT`         | no       | Default `3000`                                      |
| `NODE_ENV`     | no       | `development` / `production` / `test`               |
| `SUPABASE_URL` | yes      | Project URL                                         |
| `SUPABASE_KEY` | yes      | `service_role` key. **Server only. Never commit.**  |
| `CORS_ORIGIN`  | no       | `*` or comma-separated list of origins              |

## Deploy (one Render web service: API + dashboard)

The server serves the built dashboard from `../client/dist` when that folder exists, so the
dashboard and the API share one origin (the SameSite=Strict login cookie and the live stream need that).
The public complaint form is at `/`. The dashboard is at `/<ADMIN_PATH>`, a secret address set on the host; without
`ADMIN_PATH` it is not served. Any other address is a 404 (`src/routes/pages.routes.js`).

The `package.json` in the repository root holds the deploy scripts:

| Render setting | Value |
| -------------- | ----- |
| Root directory | (empty: repository root) |
| Build command  | `npm run build` (installs and builds `client/`, then installs `Server/` without dev packages) |
| Start command  | `npm start` |
| Health check   | `/health` |

Environment variables on the host (values never in Git): `NODE_ENV=production`, `SUPABASE_URL`,
`SUPABASE_KEY`, `ADMIN_PATH` (8-64 English letters, digits or hyphens), `JWT_SECRET` (a new value, not the local one), `CORS_ORIGIN` (the site address,
e.g. `https://<name>.onrender.com`), `TRUST_PROXY` (e.g. `1`), `IVR_SECRET` and/or `IVR_ALLOWED_IPS`,
`YEMOT_WELCOME_TEXT`, `YEMOT_ERROR_TEXT`, `LOG_FULL_ID=false`. `PORT` is set by the host.
Not needed on the host: `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` (local scripts only).
The dashboard needs no variables there (`VITE_API_URL` stays empty = same origin).

**Keep it awake.** A free instance sleeps after 15 idle minutes and a phone call would then time out.
Point a free uptime monitor at `GET /health/db` every 10 minutes: it also runs a tiny query, which keeps
the free Supabase project from pausing after 7 idle days. `503` = the database query failed.

### Where to find the URL and key in Supabase

1. Open https://supabase.com/dashboard and select the project.
2. **Project URL**: Project Settings > Data API (or the "Connect" button) > `https://<ref>.supabase.co`.
3. **service_role key**: Project Settings > API Keys > `service_role` (secret) > Reveal.
   In projects using the new key format, use a **Secret key** (`sb_secret_...`) instead.

## Table

```sql
create table if not exists public.users (
  id          bigint primary key,  -- same type as complaints.user_id; default (identity / sequence) as in Supabase
  tz          text not null unique,                              -- users_id_number_key
  phone       text,
  first_name  text,
  last_name   text,
  constraint users_id_number_check check (tz ~ '^[0-9]{9}$'),
  constraint users_phone_check     check (phone ~ '^0[0-9]{8,9}$')  -- set by db/complaints.sql
);
```

The table is not created by the files in `db/`; this is a sketch of the live table.
Check the real definition in Supabase before relying on it (the `id` type especially).
The IVR creates users as well (see "Storing the complaint" below).

A unique constraint (for example on `tz`) makes duplicates return **409**.
To add columns, update `COLUMNS` in `src/services/users.service.js` and the zod schema in `src/schemas/user.schema.js`.

## Endpoints

| Method | Path             | Success | Errors        |
| ------ | ---------------- | ------- | ------------- |
| GET    | `/health`        | 200     |               |
| GET    | `/api/users`     | 200     | 500           |
| GET    | `/api/users/:id` | 200     | 400, 404      |
| POST   | `/api/users`     | 201     | 400, 409      |
| PUT    | `/api/users/:id` | 200     | 400, 404, 409 |
| DELETE | `/api/users/:id` | 204     | 400, 404      |
| GET    | `/api/stops/:code` | 200   | 400, 404      |
| POST   | `/api/auth/login`  | 200   | 400, 401, 429 |
| POST   | `/api/auth/logout` | 204   |               |
| GET    | `/api/auth/me`     | 200   | 401           |
| GET    | `/api/complaints`  | 200   | 400, 401      |
| GET    | `/api/complaints/export` | 200 | 400, 401 |
| GET    | `/api/complaints/filters` | 200 | 401     |
| GET    | `/api/complaints/since` | 200 | 400, 401  |
| GET    | `/api/complaints/stream` | 200 (SSE) | 401, 503 |

`/api/users/*` and `/api/complaints/*` need an admin login (see "Admin dashboard" below).
`/api/users/:id` takes the numeric `users.id`.

`GET /api/stops/:code` returns the stop name for the number on the stop sign (GTFS `stop_code`,
1-5 digits): `{ "success": true, "data": { "stop_code": 638, "stop_name": "מחלף חמד" } }`.
In code: `getStopNameByCode(638)` from `src/services/stops.service.js`.

Response format:

```json
{ "success": true, "data": { } }
{ "success": false, "message": "Validation failed", "errors": [{ "field": "tz", "message": "..." }] }
```

## curl examples

```bash
curl http://localhost:3000/health

curl http://localhost:3000/api/users

curl http://localhost:3000/api/users/<id>

curl -X POST http://localhost:3000/api/users \
  -H "Content-Type: application/json" \
  -d '{"tz":"123456789","phone":"050-1234567","first_name":"Dana","last_name":"Cohen"}'

curl -X PUT http://localhost:3000/api/users/<id> \
  -H "Content-Type: application/json" \
  -d '{"phone":"052-7654321"}'

curl -X DELETE http://localhost:3000/api/users/<id> -i
```

## Row Level Security (RLS)

- The `service_role` key **bypasses RLS**. With it, the server works even when RLS is enabled and no policies exist.
- Keep RLS **enabled** on the table. Without policies, the public `anon` key cannot read or write anything. That is the safe default.
- If you use the `anon` / publishable key instead, every request is subject to RLS. Without matching policies, selects return empty arrays and writes fail (`42501`, mapped to 403). You then need explicit policies, for example:

```sql
alter table public.users enable row level security;

create policy "server read"   on public.users for select using (true);
create policy "server insert" on public.users for insert with check (true);
create policy "server update" on public.users for update using (true) with check (true);
create policy "server delete" on public.users for delete using (true);
```

These example policies open the table to anyone holding the anon key. Restrict them (for example `to authenticated` with `auth.uid()` checks) before using them in production.

**Never** expose the `service_role` key to a browser or mobile app.

## IVR: Yemot HaMashiach (`/api/ivr`)

Callers dial the system number, hear a welcome prompt and key in their ID (teudat zehut).
At the end of the call the complaint (and the user, when the ID is new) is stored in Supabase.

```
Yemot (type=api) -> /api/ivr -> rate limit -> ivrAuth -> ivr.controller -> ivr.service -> Supabase (lines / complaints / users services)
```

| File | Role |
| ---- | ---- |
| `routes/ivr.routes.js` | Route, rate limit, auth, error handler that always returns a valid Yemot answer |
| `controllers/ivr.controller.js` | Reads `Api*` params (GET query or POST form) and sends the text answer |
| `services/ivr.service.js` | Call flow (state machine), summary + menu, logging, storing the complaint (on key 1 or on hangup after the summary) |
| `services/complaints.service.js` | `submitIvrComplaint`: user + complaint in one transaction (SQL `ivr_submit_complaint`); `findTripComplaints`: early duplicate check (SQL `ivr_find_trip_complaints`) |
| `services/idValidator.js` | Israeli ID validation (padding + check digit), `maskId` |
| `services/callStateStore.js` | Call state per `ApiCallId` (stage, values keyed, last summary, failed attempts), in memory, auto-cleanup after 10 minutes |
| `utils/yemotResponse.js` | Builds Yemot commands (`read`, message + hang up). All syntax in one file |
| `middlewares/ivrAuth.js` | Shared secret token and/or IP allow list |
| `config/ivrMessages.js` | All Hebrew prompts |

### Call flow

The caller keys every value in a row. Each value is checked **at once** (an invalid value is said and
asked again, as below), but there is no confirmation per value: one summary of everything comes at the
end, followed by a menu.

0. First request of a call: `ApiPhone` is normalized (`normalizeCallerPhone`, `services/users.service.js`:
   digits only, `972...` / `+972...` -> `0...`) and must be 0 + 8-9 digits. Hidden, empty or other numbers ->
   "a complaint cannot be filed from a hidden or unrecognized number", hang up. The phone and the dial time
   (`ApiTime`, Unix seconds, when valid and within a day of the server clock; otherwise the server clock) are
   kept in the call state.
1. `ID`: welcome prompt ("... and press # to finish"), at least 5 digits, no max (input ends with `#`), `*` blocked.
   Invalid -> "invalid, try again" and `read` again. No limit by default. With `IVR_MAX_ATTEMPTS` > 0: after
   that many wrong attempts in the same call -> goodbye and hang up. Valid -> logged (masked), then `DATE`.
2. `DATE`: `1` = today, or the incident date as day + month (DDMM, 4 digits), then `#`.
   The year is inferred (`services/dateValidator.js`): the date must be within the last 30 days, Israel time,
   today included. Invalid date or format -> "invalid, try again"; older than 30 days (or a future DDMM,
   which means last year) -> "up to 30 days back, try again". `1` (`TODAY_KEY`, `parseIncidentDateInput`)
   is resolved to today's Israel date once, when it is keyed, and kept for the rest of the call (a call
   that passes midnight keeps it); the log `date_received` has `source: 'today'` or `'ddmm'`.
3. `STATION` ("key the station number and press #"): 1-5 digits, not 0, same rules as `GET /api/stops/:code`;
   the stop name is looked up with `getStopNameByCode` (`services/stops.service.js`).
   Invalid number or unknown stop -> say so and `read` `STATION` again. DB error -> error message, hang up.
   Stop names are read with TTS: `.`, `-`, `"` and `'` are replaced by spaces (e.g. "ת. מרכזית" -> "ת מרכזית").
4. `LINE`: 1-3 digits, not 0 (leading zeros are dropped: `048` -> `48`), and must stop at the station:
   `getLineRoutesAtStop` (`services/lines.service.js`) checks `gtfs_routes.route_short_name` -> `gtfs_patterns`
   -> `gtfs_pattern_stops` -> `gtfs_stops.stop_code` (any operator, direction or alternative of the line counts).
   Invalid number -> "invalid, try again"; line not at the station -> "line <number> does not stop at
   <stop name>, try again". DB error -> error message, hang up.
5. `TIME`: the planned departure time of the bus from its **origin** (first) stop, then `#`. `*` is allowed as a
   separator. `services/departureTime.js` normalizes `1405`, `945`, `14*05` (also `14:05`, `14.05`) to `HH:MM`;
   anything else, or hour > 23 / minute > 59 -> "invalid, try again".
   Date + time are combined in Asia/Jerusalem; later than now -> "not yet, try again".
   Then `findTripsByOriginDeparture` (`services/lines.service.js`, SQL `gtfs_trips_by_origin_departure`)
   looks for a planned trip of the line that stops at the station and left its origin within +/- 2 minutes
   (`TIME_TOLERANCE_MIN`) on the incident date, from the `hist_*` history (service days already resolved per
   date; trips after midnight, GTFS >= 24:00, count under the calendar date they actually ran).
   - No trip -> "no trip for line X from <origin> towards <destination> at K, try again"
     (origin / destination from `route_long_name`, left out when the line has several directions at the station).
   - Date not in `hist_days` -> the schedule of the nearest stored date on the **same weekday**
     (7, 14, ... days before or after, up to 5 weeks, `findSameWeekdayScheduleDate`; on a tie the
     earlier date) is searched instead, and the trip times are moved back to the incident date.
     The complaint keeps the incident date; the log records `scheduleDate`. Holidays are not
     taken into account. No such date either -> "sorry, there is no information about the date you keyed",
     hang up, nothing stored (after the summary, during a change: the same apology, then the date is asked again).
   - Trips of several directions match -> `read` variable `DIRECTION` ("towards <destination> press 1, ...").
     This is a choice, not a confirmation.
   As soon as the trip is known, its stops start being read in the background (see "Storing the complaint").
6. `REASON`: "key the complaint reason number and press #", followed by every active reason as
   "<description> press <code>" (`getActiveReasons`, `services/reasons.service.js`: `complaint_reasons` where
   `is_active = true`, ordered by `reason_id`, kept in memory for 60 seconds (`REASONS_CACHE_TTL_MS`); the keyed
   code is checked against the list the caller just heard, kept in the call state; the code is read digit by digit).
   No active reason -> error message, hang up. Code not in that list or not 1-4 digits -> "invalid, try again" + the list.
   Valid code, but the same complaint is already stored -> "already filed", hang up (see "Duplicate complaints").
7. `ARRIVAL` (reason 2, "late departure", `LATE_DEPARTURE_REASON_ID`, only): when the bus actually reached the
   caller's station. Same formats as the departure time. Only the format and "not in the future" are checked; an
   arrival earlier than planned is accepted. The time is put on the date of the trip's planned origin departure,
   or the next day when it is more than 12 hours earlier than that departure (departure 23:50, arrival 00:20)
   (`arrivalDateTime`, `services/departureTime.js`).
8. **Summary + menu**, one message before one `read` (nothing can be chained after `read`):
   "להלן הפרטים שהקשת", then the ID digit by digit, the date ("15 בנובמבר 2026"), the stop name, the line, the
   departure time "towards <destination>" (when known), the reason and, for a late departure only, the arrival time.
   Then the menu (variable `SUMMARY_<n>`, one key, `allowedDigits` = the keys played):

   | Key | Action |
   | --- | ------ |
   | 1 | Store the complaint (below), "thank you, details received" (or "already filed" for a duplicate), hang up |
   | 2 | Clear every value and start again from the ID |
   | 3 | Change the ID |
   | 4 | Change the date. The line does not depend on it; the time and direction are checked again |
   | 5 | Change the station. The line is checked again, then the time and direction |
   | 6 | Change the line. The time and direction are checked again |
   | 7 | Change the time. The caller picks the direction again when several match |
   | 8 | Change the reason. Late departure without an arrival -> the arrival is asked; another reason -> the arrival is dropped |
   | 9 | Change the arrival time. Played and accepted only for a late departure |

   "Checked again" means the kept value is tested against the new one without asking. If it is no longer valid,
   the usual error is played and that value is asked again. After a change of date, station or line, the direction
   chosen before is kept when it still runs at that time. The arrival time is put again on the date of the new
   trip. When everything is complete and valid again, the summary is played again. A key that is not offered
   (e.g. 9 without a late departure) plays the summary again.
9. `hangup=yes` (sent by Yemot when the caller hangs up) -> empty answer. See "Storing without confirmation".
10. Any unexpected error -> Hebrew error message and hang up (never a raw 500). Only the error message is logged.

**Values resent by Yemot.** Yemot resends every value collected so far. The current stage is kept per call on the
server, and a value is read only in the stage that asked for it. Every `read` uses "reuse existing value = no",
and when a variable arrives twice (`ID=old&ID=new`) the last value is used. The menu gets a new variable name for
every summary played (`SUMMARY_1`, `SUMMARY_2`, ...), so a key pressed at an earlier summary is never taken as
the answer to the next one.

### Storing the complaint

- As soon as the trip is known (a valid time, or the direction picked), `getTripStopsForComplaint`
  (`services/lines.service.js`) starts reading the trip's origin stop, last stop and planned time at the caller's
  stop from `hist_stop_trips` (about 3 rows). It is **not awaited**: it runs while the caller keys the reason, so
  the end of the call does not wait for it. A change that gives another trip or station starts a new read.
  A circular line visits a stop twice: the first visit where passengers may board counts. If that read failed,
  it is tried once more at the end.
- One RPC, `ivr_submit_complaint` (`db/complaints.sql`), in one transaction: finds the user by `tz` or creates it
  (`ישראל` `ישראלי`, the caller's phone; an existing user's phone is not changed), and inserts the complaint
  (`status` `new`, `updated_at` NULL, `call_id` = `ApiCallId`, `source`). Reason 2 also stores
  `planned_arrival_at` and `actual_arrival_at`; other reasons leave both NULL. `submitted_at` is the dial time.
- Success -> "thank you, details received". Failure -> "an error occurred and the complaint could not be
  stored, try again later"; the log has the masked ID and the error code only.
- The final answer is kept in the call state (no personal data) for 10 minutes: a request repeated by Yemot
  gets the same answer, and `call_id` is UNIQUE (`ON CONFLICT DO NOTHING`), so a call stores one complaint.

### Duplicate complaints

Two complaints are duplicates when all of these stored columns are equal: `user_id` (the same ID),
`incident_date`, `line_number`, `planned_departure_at`, `origin_stop_code`, `destination_stop_code`,
`waiting_stop_code`, `reason_id`. Nothing else matters: phone, `call_id`, `source`, `status` (also `resolved`
and `rejected`), arrival times, operator, names.

- **Database:** the unique index `complaints_no_duplicates_idx` (`db/complaints.sql`).
- **Early check:** once the trip is known, `ivr_find_trip_complaints` reads in the background which reasons this
  user already filed for it. It is used as soon as the reason is known, before the arrival time or the summary, and
  again after every change in the menu. Duplicate -> `duplicateComplaint` ("already filed"), hang up. Nothing is
  stored, not even a set summarized before the change. The call waits for the check at most 1.5 seconds
  (`DUPLICATE_CHECK_TIMEOUT_MS`); if it fails or is late, `duplicate_check_failed` is logged and the call goes on.
- **When storing:** `ivr_submit_complaint` checks `call_id` first (same call -> the same complaint, not a duplicate).
  For a duplicate from another call, also at the same moment, it inserts nothing and returns the stored complaint
  with `duplicate = true`. After key 1 the caller hears `duplicateComplaint`; after a hangup it is only logged.
  Open dashboards are not told.
- **Log:** `complaint_duplicate` with `complaintId` of the stored complaint and `step` (`precheck` / `save`), without
  the ID or the phone.

**Migration.** Run `npm run db:complaints` **before** deploying the server. It fails and changes nothing when
duplicates are already stored. Check first (read-only):

```sql
SELECT user_id, incident_date, line_number, planned_departure_at,
       origin_stop_code, destination_stop_code, waiting_stop_code, reason_id,
       count(*) AS copies,
       array_agg(complaint_id ORDER BY submitted_at, complaint_id) AS complaint_ids  -- the first one is the oldest
FROM public.complaints
GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
HAVING count(*) > 1;
```

### Storing without confirmation (hangup after the summary)

- Hangup **before the first summary** -> nothing is stored.
- Hangup **after the summary** without key 1 -> the last complete set played in the summary is stored, with
  `complaints.source = 'hangup'` (key 1 stores `'confirmed'`). This is also the set stored when the caller hangs up
  in the middle of a change or of keying everything again (key 2): the values being keyed are not used.
  The same happens when the call ends otherwise after a summary (too many wrong IDs after key 2, no active reason).
- The empty answer to Yemot does not wait: the complaint is stored in the background. A failure is logged
  (`complaint_save_failed`, `source: "hangup"`, masked ID).
- A duplicate of a stored complaint is not stored (see "Duplicate complaints").
- Stored once: the call state is set to "done" before storing, so a hangup after key 1 (even while storing) or a
  hangup notice sent twice stores nothing more; `call_id` UNIQUE covers the rest.
- `submitted_at` is the dial time, as for a confirmed complaint.

Example answers:

```
read=t-שלום וברוכים הבאים למערכת תלונות אוטובוסים.t-נא הקש מספר תעודת זהות ולסיום הקש סולמית=ID,no,,5,10,No,yes,no
read=t-נא הקש את מספר הקו ולאחריו הקש סולמית=LINE,no,,1,10,No,yes,no
read=t-להלן הפרטים שהקשת.t-מספר תעודת זהות.d-123456782.t-תאריך.t-15 בנובמבר 2026.t-תחנה.t-מחלף חמד.t-קו.t-960.t-שעת יציאה.t-14:05.t-לכיוון ת מרכזית תל אביב יפו.t-סיבת התלונה.t-האוטובוס לא הגיע.t-לאישור ושליחת התלונה הקש אחת.t-להקשה מחודשת של כל הפרטים הקש שתיים.t-לשינוי מספר תעודת הזהות הקש שלוש.t-לשינוי התאריך הקש ארבע.t-לשינוי התחנה הקש חמש.t-לשינוי מספר הקו הקש שש.t-לשינוי שעת היציאה הקש שבע.t-לשינוי סיבת התלונה הקש שמונה=SUMMARY_1,no,1,1,10,No,yes,yes,,1.2.3.4.5.6.7.8
id_list_message=t-תודה.t-הפרטים התקבלו&go_to_folder=hangup
```

`read` options in order: variable name, reuse existing value (`no` = always ask), max digits, min digits,
timeout seconds, playback type (`No` = no read-back), block `*`, block `0`, replace char, allowed values.
`d-<digits>` plays a number digit by digit.
Source: the official "מודול API" docs, https://f2.freeivr.co.il/topic/56.

The call state (stage, values keyed, last summary, attempt counter) lives in process memory. A server restart
during a call loses it, and a hangup after that stores nothing. With more than one server instance, move it to shared
storage (Redis or a Supabase table). See `services/callStateStore.js`.

### Environment variables

| Name | Default | Description |
| ---- | ------- | ----------- |
| `IVR_SECRET` | - | Shared secret, at least 16 characters. Yemot must send it as `token` |
| `IVR_ALLOWED_IPS` | - | Optional comma-separated IP allow list (exact match) |
| `LOG_FULL_ID` | `false` | `true` logs the full ID (development only). `false` logs `******782` |
| `IVR_MAX_ATTEMPTS` | `0` | Wrong attempts per call before hanging up. `0` = no limit |
| `IVR_RATE_LIMIT` | `300` | Requests per minute per IP on `/api/ivr` |
| `IVR_USE_RECORDINGS` | `true` | `false` = every sentence is read by TTS, even when `config/ivrRecordings.js` has a recording for it |
| `TRUST_PROXY` | - | Express `trust proxy` value behind ngrok / a load balancer (for example `1`). Needed for `IVR_ALLOWED_IPS` |

Auth rules: if both `IVR_SECRET` and `IVR_ALLOWED_IPS` are set, both must pass.
If neither is set, `/api/ivr` is open in development and **rejects every request in production**.

### Yemot extension setup (`ext.ini`)

Create a folder (for example `/1`) in the Yemot system and set:

```ini
type=api
api_link=https://your-domain.example/api/ivr
api_add_0=token=<IVR_SECRET value>
; optional: send as POST form instead of GET
; api_url_post=yes
```

- Hangup notifications are sent by default (`hangup=yes`). Do not set `api_hangup_send=no`,
  or the attempt counter is cleared only by the 10-minute timeout.
- To make this the entry point of the system, route the main folder to this folder.

### Run locally with a public tunnel

```bash
npm run dev                               # server on http://localhost:3000
ngrok http 3000                           # or: cloudflared tunnel --url http://localhost:3000
```

Use the HTTPS URL the tunnel prints in `api_link` (for example `https://abcd-1234.ngrok-free.app/api/ivr`).
Set `TRUST_PROXY=1` in `.env` if you use `IVR_ALLOWED_IPS`. Quick tunnel URLs change on every run,
so update `api_link` each time.

### curl examples (simulate Yemot)

```bash
TOKEN=<IVR_SECRET value>

# 1. call starts
curl "http://localhost:3000/api/ivr?token=$TOKEN&ApiCallId=abc123&ApiPhone=0501234567&ApiDID=0771234567&ApiExtension=1&ApiTime=1763460000"

# 2. valid ID -> asks for the date at once (no confirmation)
curl "http://localhost:3000/api/ivr?token=$TOKEN&ApiCallId=abc123&ApiPhone=0501234567&ID=123456782"

# 2b. date (1 = today) -> asks for the station; ... the summary comes after the last value
curl "http://localhost:3000/api/ivr?token=$TOKEN&ApiCallId=abc123&ApiPhone=0501234567&ID=123456782&DATE=1"

# 2c. at the first summary: 1 = store (variable SUMMARY_1; the next summary uses SUMMARY_2)
#     curl ".../api/ivr?...&ID=...&DATE=...&STATION=...&LINE=...&TIME=...&REASON=...&SUMMARY_1=1"

# 3. invalid ID (asks again; hangs up only when IVR_MAX_ATTEMPTS > 0 is reached)
curl "http://localhost:3000/api/ivr?token=$TOKEN&ApiCallId=abc123&ApiPhone=0501234567&ID=123456789"

# 4. caller hung up (after a summary: the last summarized set is stored, source 'hangup')
curl "http://localhost:3000/api/ivr?token=$TOKEN&ApiCallId=abc123&ApiPhone=0501234567&hangup=yes"

# POST form (api_url_post=yes)
curl -X POST http://localhost:3000/api/ivr \
  -d "token=$TOKEN" -d "ApiCallId=abc123" -d "ApiPhone=0501234567" -d "ID=123456782"
```

### Tests

```bash
npm test     # node:test + supertest: ID validator, response builders, /api/ivr flow (Supabase mocked)
```

### Privacy

An ID number is sensitive personal data. Before storing IDs (or call records linked to them):

- Comply with the Israeli Protection of Privacy Law, 5741-1981, and the Privacy Protection
  (Data Security) Regulations, 2017. This includes a database registration check, a defined purpose,
  access control and retention limits.
- Keep RLS enabled on every table that holds IDs. Consider encrypting the column (for example with
  `pgsodium` / Supabase Vault) or storing a keyed hash (HMAC) for lookups.
- Keep `LOG_FULL_ID=false` in production. Error logs never contain the keyed ID.

> The older `/yemot/incoming` route (welcome message only) still exists and is unchanged.

## GTFS data (Ministry of Transport timetables)

`npm run gtfs:import` downloads the official feed
(`https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip`, ~140MB) and loads it
into Postgres. Requires `DATABASE_URL` in `.env` (see `.env.example`). Takes about 2 minutes.

```bash
npm run gtfs:import                      # download + import
npm run gtfs:import -- --skip-download   # reuse data/gtfs/israel-public-transportation.zip
```

How it works (`scripts/gtfs-import.js`):

1. Downloads to `data/gtfs/` (git-ignored), 3 attempts, checks the size.
2. Reads the zip locally. Refuses to load a feed with suspiciously few rows.
3. `stop_times.txt` (~10M rows, too big for the Supabase free tier) is **not stored**. It is
   compressed into stop patterns and timing profiles. Times are reconstructed exactly.
4. Loads everything into the `gtfs_staging` schema with `COPY` (all foreign keys checked).
5. Swaps the staging tables into `public` in one transaction. On failure the previous data stays.
6. Logs the run in `gtfs_feeds`.

Schema: `db/gtfs_schema.sql` (data tables, replaced on every import) and `db/gtfs_feeds.sql`
(import log, kept).

| Table                  | Content                                                        |
| ---------------------- | -------------------------------------------------------------- |
| `gtfs_agency`          | Operators                                                      |
| `gtfs_stops`           | Stops; `stop_code` is the number on the stop sign              |
| `gtfs_routes`          | Lines (one row per line + direction + alternative)             |
| `gtfs_calendar`        | Days and date range of each `service_id`                       |
| `gtfs_patterns`        | Distinct ordered stop lists of a route                         |
| `gtfs_pattern_stops`   | Stops of a pattern in order (`stop_sequence` 1..n)             |
| `gtfs_timing_profiles` | Distinct timings of a pattern                                  |
| `gtfs_profile_offsets` | Seconds after the origin departure at each stop               |
| `gtfs_trips`           | Trips; `origin_departure_sec` = departure from the first stop  |
| `gtfs_feeds`           | Import log                                                     |

View `gtfs_trip_stop_times` gives the planned time of every trip at every stop.
All times are **seconds after midnight** of the service day and can exceed 24h (after-midnight trips).

```sql
-- Lines that stop at stop sign 638, with planned times
select r.route_short_name, a.agency_name,
       to_char(make_interval(secs => v.departure_sec), 'HH24:MI') as planned
from gtfs_trip_stop_times v
join gtfs_stops  s using (stop_id)
join gtfs_routes r using (route_id)
join gtfs_agency a using (agency_id)
where s.stop_code = 638
order by v.departure_sec;
```

Notes:

- Every import **drops and recreates** the `gtfs_*` data tables (`DROP ... CASCADE`). Do not add
  foreign keys from other tables (for example complaints) to them. Copy the values instead.
- `route_id` / `trip_id` / `stop_id` can change between feeds. Store `stop_code`, line number and
  operator in complaints.
- RLS is enabled with no policies; only the server key (`service_role`) can read the tables.
- The DB connection uses TLS without CA verification (`rejectUnauthorized: false`), because
  Supabase uses its own CA.

### History (planned schedule of the last 35 days)

The `gtfs_*` tables only hold the current feed, which covers today and the coming weeks.
For past dates, every import also saves **today's** plan into the `hist_*` tables
(`db/gtfs_history.sql`, never dropped), and deletes days older than `GTFS_HISTORY_DAYS` (default 35).

Rows are content-addressed (`content_hash` = md5 of the content, as uuid; rows reference each other
by short integer `*_key`s). An unchanged stop, route, stop
list, timing, trip or service group is stored once, however many days use it. Each day only adds
`hist_service_days` rows (~10k): which service groups ran on that date. `hist_days` lists the
covered dates and the file each came from.

```sql
-- Planned departures of line 480 from stop sign 4170 on 2026-11-10 (local time)
select planned_at, agency_name, route_long_name
from gtfs_planned_departures('2026-11-10', 4170, '480');

-- Is the date covered at all? (no rows above + not covered = unknown, not "no trip")
select * from hist_days where service_date = '2026-11-10';
```

From Node: `supabase.rpc('gtfs_planned_departures', { p_date, p_stop_code, p_line })`.
`p_line` = `null` returns all lines at the stop. Trips after midnight that belong to the previous
service day (GTFS times >= 24:00) are included under the calendar date they actually run.

Both functions read the view `hist_stop_trips` (every trip x service date x stop; filter it, never
select it whole). To check a departure time from the origin stop:

```sql
-- Trips of line 480 via stop sign 4170 that left their first stop between 14:03 and 14:07
select trip_key, origin_departure_at, direction_id, route_long_name
from gtfs_trips_by_origin_departure(4170, '480', '2026-11-10 14:03', '2026-11-10 14:07');
```

After changing `db/gtfs_history.sql`, apply it to the database: it runs on every `npm run gtfs:import`
/ `gtfs:backfill`, or run the file once in the Supabase SQL editor.

Past days come from the daily GTFS archive of the Public Knowledge Workshop (Open Bus Stride):
`https://openbus-stride-public.s3.eu-west-1.amazonaws.com/gtfs_archive/YYYY/MM/DD/israel-public-transportation.zip`.

```bash
npm run gtfs:backfill                          # load missing days of the last 35
npm run gtfs:backfill -- --days 10             # only the last 10 days
npm run gtfs:backfill -- --date 2026-11-10 --force   # reload one date
```

### Nightly run (GitHub Actions)

`.github/workflows/gtfs-nightly.yml` (repository root) runs every night at 01:00 UTC
(03:00 Israel winter time, 04:00 summer): `npm run gtfs:import`. Past days are not filled
automatically; a night that failed can be filled by hand with `npm run gtfs:backfill -- --date YYYY-MM-DD`.

- Needs the repository secret `DATABASE_URL` (Settings > Secrets and variables > Actions).
- Scheduled workflows run only from the default branch (`main`).
- Manual run: Actions > GTFS nightly import > Run workflow.
- A failed run makes GitHub email the repository owner; every run is also logged in `gtfs_feeds`.
- If `gtfs.mot.gov.il` refuses the download (it may block servers abroad), the import uses
  today's copy from the archive above.

## Public complaint form (`/complaint`, `/api/public`)

One page for the public, built from `../client/complaint.html`. The rules are the IVR's
(`services/complaintChecks.service.js`), and a complaint is stored in the same tables with `channel = 'web'`.
The visitor is **not verified**: anyone can type any ID.

Before the first deploy: `npm run db:complaints`, then `npm run db:admin`, then the server. The server version
before the form works with the new database, so going back needs no SQL. Do not use `db:complaints:rollback`
for that: it deletes all complaints.

| Route | |
| ----- | --- |
| `GET /api/public/form` | reasons, captcha site key, whether receipts are sent, IVR phone number |
| `GET /api/public/stops?q=` | up to 20 stops by number or part of the name |
| `GET /api/public/stops/:code/lines` | stop name and the lines that stop there |
| `GET /api/public/trips?date&stop&line&time` | the trip that left its origin at the time (2 minutes each way), one per direction |
| `POST /api/public/complaints` | 201 `{ complaintId }`; 422 with every wrong field `errors: [{ field, code }]`; 409 `DUPLICATE`; 403 / 503 captcha |

| Variable | Default | |
| -------- | ------- | --- |
| `PUBLIC_FORM_ENABLED` | `false` | `true` opens the form. Otherwise every route answers 503 `FORM_DISABLED` |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | - | Cloudflare Turnstile. Without them production rejects every complaint |
| `PUBLIC_IVR_PHONE` | - | Shown when sending fails |
| `MAIL_API_KEY`, `MAIL_FROM` | - | Receipt by email through Resend. Empty = none |
| `PUBLIC_RATE_LIMIT`, `PUBLIC_SUBMIT_RATE_LIMIT` | `120`, `20` | Per IP: GET per minute, complaints per 15 minutes. `TRUST_PROXY` must be right |

- **Contact details:** what was typed is kept in the complaint (`contact_*`, `caller_phone`). An existing user only
  gets a missing email, and a name in place of the IVR's 'ישראל ישראלי'.
- **Logs:** `source: "web"`, the error codes and field names. Never an ID, name, phone or email.
- **Security policy:** only `/complaint` may load scripts and frames from `challenges.cloudflare.com` (`app.js`).

## Admin dashboard (`/api/auth`, `/api/complaints`)

The React dashboard is in `../client` (see `client/README.md`). Setup, once:

```bash
npm run db:complaints   # complaint tables, unique index against duplicates, IVR functions (see "Duplicate complaints")
npm run db:admin        # admins table + admin_search_complaints / admin_complaint_filter_options
npm run create-admin    # first admin from ADMIN_USERNAME / ADMIN_PASSWORD in .env
```

Without `DATABASE_URL`, paste `db/complaints.sql`, then `db/admin.sql`, into the Supabase SQL editor
(Dashboard > SQL Editor > New query > Run). Both are safe to run again.
Rollback: `npm run db:admin:rollback -- --yes` (deletes all admins).

| File | Role |
| ---- | ---- |
| `db/admin.sql` | `admins` table; `admin_search_complaints` (filters, sort, paging, total, count per reason in one call); `admin_complaint_filter_options` |
| `services/auth.service.js` | bcrypt check, JWT (HS256, 8 hours), username normalization (trim, NFC) |
| `middlewares/requireAdmin.js` | token from the `admin_token` cookie or `Authorization: Bearer`; 401 otherwise |
| `services/adminComplaints.service.js` | list / export / since / one row, all through the SQL functions |
| `services/complaintEvents.js` | in-process bus: the IVR publishes a stored complaint, the SSE route sends it |
| `controllers/complaints.controller.js` | JSON routes + the SSE stream |
| `scripts/create-admin.js` | `npm run create-admin` |

**Login.** `POST /api/auth/login` `{ "username", "password" }` sets the cookie `admin_token`
(httpOnly, SameSite=Strict, Path=/api, Secure in production, 8 hours) and returns
`{ username, expiresAt, token }`. Wrong username and wrong password give the same 401.
Failed attempts are limited per IP (`LOGIN_RATE_LIMIT`, 15 minutes).

**Why a cookie.** Page scripts cannot read an httpOnly cookie, so an XSS bug cannot steal the token.
`EventSource` cannot send headers, but it sends cookies: the live stream is authenticated the same way,
with no token in the URL (URLs end up in logs and browser history). SameSite=Strict blocks
cross-site requests (CSRF). The dashboard must therefore be served from the same site as the API
(the Vite proxy in development).

**`GET /api/complaints`** query (all optional, combined with AND): `line`, `operator`,
`departureTimeFrom` / `departureTimeTo` (HH:mm, planned departure from the origin stop; from > to = over midnight),
`customerId` (digits, partial match in users.tz), `customerPhone` (digits, partial match in users.phone or
complaints.caller_phone), `problemDateFrom` / `problemDateTo`, `submittedFrom` / `submittedTo`
(YYYY-MM-DD, Israel date), `reasonId`, `sortBy` (`customerId`, `customerPhone`, `callerPhone`, `submittedAt`,
`incidentDate`, `waitingStop`, `line`, `operator`, `originStop`, `destinationStop`, `departureTime`, `reason`,
`arrivalTime`; default `submittedAt`), `sortDir` (`asc` / `desc`, default `desc`), `page`, `pageSize` (10, 20, 50; default 20).
Answer: `{ rows, total, page, pageSize, totalPages, stats: { total, byReason: [{ reasonId, description, count }] } }`.
`stats` covers all filtered rows. Times are Israel local time without a zone (`YYYY-MM-DDTHH:mm:ss`).

**`GET /api/complaints/export`**: same filters and sort, no paging, at most 50,000 rows (`truncated: true` beyond).

**Live updates.** After the IVR stores a new complaint (`created = true`), `GET /api/complaints/stream`
sends `event: complaint` with the row (same shape as the list), and `event: ping` every 25 seconds
(the dashboard treats 60 seconds of silence as a dropped stream). `GET /api/complaints/since?afterId=N`
returns newer complaints, for the dashboard's 30-second fallback. The bus is in memory: with more than
one server process, a dashboard hears only complaints stored by its own process (the 30-second check
still finds the rest only while the stream is down; use Supabase Realtime or Postgres LISTEN/NOTIFY
if the server is scaled out).

