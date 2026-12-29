# Bus complaints – admin dashboard (React + Vite)

Dashboard for admins: complaints table with filters, sorting and paging, four charts, Excel export,
and live updates of new complaints. All data comes from the server in `../Server` (never directly from Supabase).

## Run

```bash
cp .env.example .env     # API_PROXY_TARGET = address of the server, e.g. http://localhost:3000
npm install
npm run dev              # http://localhost:5173
```

The server must be running (`cd ../Server && npm run dev`). Sign in with an admin created by
`npm run create-admin` in the server.

| Command | |
| --- | --- |
| `npm run dev` | development server with the `/api` proxy |
| `npm run build` | production build in `dist/` |
| `npm run preview` | serves `dist/` with the same proxy |
| `npm test` | unit tests (formats, filter matching, Excel file) |

## Environment (`client/.env`)

| Variable | |
| --- | --- |
| `API_PROXY_TARGET` | Server address. Requests to `/api` are forwarded there, so the dashboard and the API share one origin |
| `VITE_API_URL` | Optional. Full API address when `dist/` is served without the proxy. Must be the same site (login cookie is SameSite=Strict) and listed in the server's `CORS_ORIGIN` |

## Structure

| Path | |
| --- | --- |
| `src/api/` | `http.js` (fetch wrapper, cookies, 401 → sign out), `auth.js`, `complaints.js` |
| `src/auth/` | `AuthContext.jsx` (sign-in state, auto sign-out after 8 hours or on any 401), `RequireAuth.jsx` |
| `src/pages/` | `LoginPage.jsx`, `DashboardPage.jsx` (state: filters, sort, paging, live updates) |
| `src/components/` | `Header`, `ChartsPanel` (Recharts rings), `FilterBar`, `ExportButtons`, `ComplaintsTable`, `Pagination`, `ComplaintModal`, `ReasonTag`, `Toasts`, `Icons` |
| `src/hooks/` | `useComplaints.js` (page loading, cancels stale requests), `useLiveComplaints.js` (SSE + 30 s fallback) |
| `src/utils/` | `columns.js` (one column list for table, details and Excel), `filters.js`, `format.js`, `reasons.js` (fixed color per reason), `exportExcel.js` |
| `src/styles/` | `theme.css` (design option 1 colors), `app.css` |

## Public complaint form (`/` in production, `/complaint` in `npm run dev`)

A second page of the same build: `complaint.html` and `src/public-form/` (no login, no dashboard code). It imports the
pure validators in `../Server/src/services`, so the browser and the server share the rules. Dev address:
http://localhost:5173/complaint, with `PUBLIC_FORM_ENABLED=true` in the server's `.env`.
`formState.js` holds the state rules, `messages.js` all error texts. See `Server/README.md` for the API and settings.

## Security

- The login token is in an httpOnly cookie: page scripts never see it. The dashboard keeps only the username and expiry time.
- Any 401 from the server returns to the login screen with "פג תוקף ההתחברות, יש להתחבר מחדש".
- No secrets in this folder: `VITE_*` values end up in the browser bundle, so put nothing secret there.
