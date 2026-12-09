// Display formats. The server sends Israel local times without a time zone
// ('YYYY-MM-DDTHH:mm:ss') and dates as 'YYYY-MM-DD'; they are cut as text, never
// converted, so the browser's time zone cannot shift them.

export const EMPTY = '—';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const TIME_RE = /T(\d{2}):(\d{2})/;

/** '2026-12-09' or '2026-12-09T08:42:00' -> '09/12/2026' */
export const formatDate = (value) => {
  const m = DATE_RE.exec(value ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : EMPTY;
};

/** '2026-12-09T08:42:00' -> '08:42' */
export const formatTime = (value) => {
  const m = TIME_RE.exec(value ?? '');
  return m ? `${m[1]}:${m[2]}` : EMPTY;
};

/** '2026-12-09T08:42:00' -> '09/12/2026 08:42' */
export const formatDateTime = (value) => {
  const date = formatDate(value);
  const time = formatTime(value);
  return date === EMPTY || time === EMPTY ? EMPTY : `${date} ${time}`;
};

/** '0501234567' -> '050-1234567', '021234567' -> '02-1234567' */
export const formatPhone = (value) => {
  const p = String(value ?? '');
  if (/^05\d{8}$/.test(p) || /^07\d{8}$/.test(p)) return `${p.slice(0, 3)}-${p.slice(3)}`;
  if (/^0\d{8}$/.test(p)) return `${p.slice(0, 2)}-${p.slice(2)}`;
  return p || EMPTY;
};

/** { code: 21154, name: 'תחנה מרכזית ירושלים' } -> '21154, תחנה מרכזית ירושלים' */
export const formatStop = (stop) => (stop?.code ? `${stop.code}, ${stop.name ?? ''}`.trim() : EMPTY);

/** Digits only: '050-123 45' -> '05012345' */
export const digitsOnly = (value) => String(value ?? '').replace(/\D/g, '');
