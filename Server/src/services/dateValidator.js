// Incident date keyed on the phone as DDMM (4 digits), or TODAY_KEY for today.
// The web form sends a full date (YYYY-MM-DD) instead: validateIsoIncidentDate.
// Pure functions, no dependencies.
// The year is inferred: the date must be within the last MAX_DAYS_BACK days,
// so a DDMM later than today belongs to the previous year.

export const MAX_DAYS_BACK = 30;
const TIME_ZONE = 'Asia/Jerusalem';
const DAY_MS = 24 * 60 * 60 * 1000;

const HEBREW_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר',
];

// Current wall-clock time in Israel: { year, month (1-12), day, hour (0-23), minute, second }
export const nowInIsrael = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
};

// Today's calendar date in Israel: { year, month (1-12), day }
export const todayInIsrael = (now = new Date()) => {
  const { year, month, day } = nowInIsrael(now);
  return { year, month, day };
};

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Validates a DDMM date relative to today (Israel time).
 * Returns { valid: true, date: 'YYYY-MM-DD', year, month, day }
 * or { valid: false, reason: 'bad_format' | 'bad_date' | 'out_of_range' }.
 */
export const validateIncidentDate = (raw, now = new Date()) => {
  const input = String(raw ?? '').trim();
  if (!/^\d{4}$/.test(input)) return { valid: false, reason: 'bad_format' };

  const day = Number(input.slice(0, 2));
  const month = Number(input.slice(2, 4));
  if (month < 1 || month > 12 || day < 1 || day > 31) return { valid: false, reason: 'bad_date' };

  const today = todayInIsrael(now);
  const isLaterThisYear = month > today.month || (month === today.month && day > today.day);
  const year = isLaterThisYear ? today.year - 1 : today.year;

  // Reject days that do not exist in that month (e.g. 31/04, 29/02 in a non-leap year)
  const dateUtc = Date.UTC(year, month - 1, day);
  if (new Date(dateUtc).getUTCDate() !== day) return { valid: false, reason: 'bad_date' };

  const daysBack = (Date.UTC(today.year, today.month - 1, today.day) - dateUtc) / DAY_MS;
  if (daysBack > MAX_DAYS_BACK) return { valid: false, reason: 'out_of_range' };

  return { valid: true, date: `${year}-${pad2(month)}-${pad2(day)}`, year, month, day };
};

/**
 * Validates a full date 'YYYY-MM-DD' (web form) relative to today (Israel time).
 * Same result shape and reasons as validateIncidentDate; a future date is 'out_of_range'.
 */
export const validateIsoIncidentDate = (raw, now = new Date()) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw ?? '').trim());
  if (!match) return { valid: false, reason: 'bad_format' };

  const [year, month, day] = match.slice(1).map(Number);
  // Reject dates that do not exist (e.g. 2026-02-29, month 13)
  const dateUtc = new Date(Date.UTC(year, month - 1, day));
  if (dateUtc.getUTCMonth() !== month - 1 || dateUtc.getUTCDate() !== day) {
    return { valid: false, reason: 'bad_date' };
  }

  const today = todayInIsrael(now);
  const daysBack = (Date.UTC(today.year, today.month - 1, today.day) - dateUtc.getTime()) / DAY_MS;
  if (daysBack < 0 || daysBack > MAX_DAYS_BACK) return { valid: false, reason: 'out_of_range' };

  return { valid: true, date: match[0], year, month, day };
};

// Key that means "the problem happened today" (instead of DDMM)
export const TODAY_KEY = '1';

/**
 * Parses the date step input: TODAY_KEY = today in Israel time, otherwise DDMM
 * (validateIncidentDate). Same result shape as validateIncidentDate.
 */
export const parseIncidentDateInput = (raw, now = new Date()) => {
  const input = String(raw ?? '').trim();
  if (input === TODAY_KEY) {
    const { year, month, day } = todayInIsrael(now);
    return { valid: true, date: `${year}-${pad2(month)}-${pad2(day)}`, year, month, day };
  }
  return validateIncidentDate(input, now);
};

// { year: 2026, month: 11, day: 15 } -> "15 בנובמבר 2026" (for TTS)
export const formatHebrewDate = ({ year, month, day }) =>
  `${day} ב${HEBREW_MONTHS[month - 1]} ${year}`;
