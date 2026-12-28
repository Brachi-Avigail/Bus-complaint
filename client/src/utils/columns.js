import { EMPTY, formatDate, formatDateTime, formatPhone, formatStop, formatTime } from './format.js';
import { isLateDeparture } from './reasons.js';

const CHANNELS = { ivr: 'טלפון', web: 'אתר' };

/**
 * Complaint table columns, in order (right to left). One definition for the table,
 * the details window and the Excel file, so all three always match.
 *   key   sortBy value sent to the server
 *   text  display text (also the Excel cell)
 */
export const COLUMNS = [
  { key: 'customerId', label: 'ת"ז הממתין', text: (r) => r.customerId ?? EMPTY, numeric: true, width: 13 },
  { key: 'customerPhone', label: 'טלפון הממתין', text: (r) => formatPhone(r.customerPhone), numeric: true, width: 14 },
  { key: 'callerPhone', label: 'טלפון בפנייה', text: (r) => formatPhone(r.callerPhone), numeric: true, width: 14 },
  { key: 'submittedAt', label: 'תאריך ושעת הגשת התלונה', text: (r) => formatDateTime(r.submittedAt), numeric: true, width: 22 },
  { key: 'incidentDate', label: 'תאריך הבעיה', text: (r) => formatDate(r.incidentDate), numeric: true, width: 13 },
  { key: 'waitingStop', label: 'התחנה בה המתין', text: (r) => formatStop(r.waitingStop), width: 32 },
  { key: 'line', label: 'קו', text: (r) => r.line ?? EMPTY, width: 7 },
  { key: 'operator', label: 'חברה מפעילה', text: (r) => r.operator ?? EMPTY, width: 18 },
  { key: 'originStop', label: 'תחנת מוצא', text: (r) => formatStop(r.originStop), width: 32 },
  { key: 'destinationStop', label: 'תחנת יעד', text: (r) => formatStop(r.destinationStop), width: 32 },
  { key: 'departureTime', label: 'שעת יציאה', text: (r) => formatTime(r.plannedDepartureAt), numeric: true, width: 11 },
  { key: 'reason', label: 'סיבת התלונה', text: (r) => r.reason?.description ?? EMPTY, width: 18 },
  {
    key: 'arrivalTime',
    label: 'שעת הגעה לתחנה',
    // Only for a late departure; other reasons have no arrival time
    text: (r) => (isLateDeparture(r) ? formatTime(r.actualArrivalAt) : EMPTY),
    numeric: true,
    width: 15,
  },
  { key: 'channel', label: 'ערוץ', text: (r) => CHANNELS[r.channel] ?? EMPTY, width: 9 },
];

// Details window and Excel only: what the visitor typed in the web form (empty for phone complaints)
export const DETAIL_COLUMNS = [
  ...COLUMNS,
  { key: 'contactName', label: 'שם הפונה', text: (r) => r.contactName ?? EMPTY, width: 20 },
  { key: 'contactEmail', label: 'מייל', text: (r) => r.contactEmail ?? EMPTY, width: 28 },
];

// A new sort column starts newest/largest first for dates, A-Z for the rest
export const DEFAULT_SORT = { sortBy: 'submittedAt', sortDir: 'desc' };
export const DESC_FIRST = new Set(['submittedAt', 'incidentDate']);
