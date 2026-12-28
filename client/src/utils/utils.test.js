import { describe, expect, test } from 'vitest';
import dayjs from 'dayjs';
import { formatDate, formatDateTime, formatPhone, formatStop, formatTime } from './format.js';
import { activeFilterCount, defaultFilters, matchesFilters, toQuery } from './filters.js';
import { DETAIL_COLUMNS, COLUMNS } from './columns.js';
import { exportFileName, buildWorkbook } from './exportExcel.js';

const ROW = {
  id: 7,
  submittedAt: '2026-12-09T08:42:10',
  incidentDate: '2026-12-08',
  customerId: '012345678',
  customerPhone: '0501234567',
  callerPhone: '0529876543',
  waitingStop: { code: 21154, name: 'תחנה מרכזית ירושלים' },
  line: '480',
  operator: 'אגד',
  originStop: { code: 1, name: 'מוצא' },
  destinationStop: { code: 2, name: 'יעד' },
  plannedDepartureAt: '2026-12-08T23:15:00',
  reason: { id: 2, description: 'יציאה מאוחרת' },
  actualArrivalAt: '2026-12-08T23:50:00',
  plannedArrivalAt: '2026-12-08T23:30:00',
  channel: 'web',
  contactName: 'דוד כהן',
  contactEmail: 'visitor@example.com',
};

describe('format', () => {
  test('dates, times and phones', () => {
    expect(formatDate('2026-12-08')).toBe('08/12/2026');
    expect(formatDateTime('2026-12-09T08:42:10')).toBe('09/12/2026 08:42');
    expect(formatTime('2026-12-08T23:15:00')).toBe('23:15');
    expect(formatTime(null)).toBe('—');
    expect(formatPhone('0501234567')).toBe('050-1234567');
    expect(formatPhone('021234567')).toBe('02-1234567');
    expect(formatPhone(null)).toBe('—');
  });

  test('stop = "number, name"', () => {
    expect(formatStop(ROW.waitingStop)).toBe('21154, תחנה מרכזית ירושלים');
  });
});

describe('columns', () => {
  test('order and arrival time only for a late departure', () => {
    expect(COLUMNS.map((c) => c.label)).toEqual([
      'ת"ז הממתין', 'טלפון הממתין', 'טלפון בפנייה', 'תאריך ושעת הגשת התלונה', 'תאריך הבעיה',
      'התחנה בה המתין', 'קו', 'חברה מפעילה', 'תחנת מוצא', 'תחנת יעד', 'שעת יציאה',
      'סיבת התלונה', 'שעת הגעה לתחנה', 'ערוץ',
    ]);
    const arrival = COLUMNS.find((c) => c.key === 'arrivalTime');
    expect(arrival.text(ROW)).toBe('23:50');
    expect(arrival.text({ ...ROW, reason: { id: 1, description: 'אי יציאה' }, actualArrivalAt: null })).toBe('—');
  });
});

describe('filters', () => {
  test('default: last 30 days by problem date only', () => {
    const f = defaultFilters(dayjs('2026-12-09'));
    expect(f.problemDateFrom).toBe('2026-11-09');
    expect(f.problemDateTo).toBe('2026-12-09');
    expect(activeFilterCount(f)).toBe(2);
    expect(toQuery(f)).toEqual({ problemDateFrom: '2026-11-09', problemDateTo: '2026-12-09' });
  });

  test('toQuery keeps digits only for ID and phone', () => {
    expect(toQuery({ customerId: '01-23', customerPhone: '050-12', line: '' })).toEqual({
      customerId: '0123',
      customerPhone: '05012',
    });
    expect(toQuery({ customerPhone: '--' })).toEqual({});
  });

  test('matchesFilters follows the server rules', () => {
    expect(matchesFilters(ROW, {})).toBe(true);
    expect(matchesFilters(ROW, { line: '480', operator: 'אגד', reasonId: '2' })).toBe(true);
    expect(matchesFilters(ROW, { line: '48' })).toBe(false);
    expect(matchesFilters(ROW, { customerId: '2345' })).toBe(true);
    expect(matchesFilters(ROW, { customerId: '999' })).toBe(false);
    expect(matchesFilters(ROW, { customerPhone: '052-98' })).toBe(true); // caller phone
    expect(matchesFilters(ROW, { customerPhone: '050123' })).toBe(true); // user phone
    expect(matchesFilters(ROW, { problemDateFrom: '2026-12-08', problemDateTo: '2026-12-08' })).toBe(true);
    expect(matchesFilters(ROW, { problemDateFrom: '2026-12-09' })).toBe(false);
    expect(matchesFilters(ROW, { submittedFrom: '2026-12-09', submittedTo: '2026-12-09' })).toBe(true);
    expect(matchesFilters(ROW, { submittedTo: '2026-12-08' })).toBe(false);
    expect(matchesFilters(ROW, { reasonId: '1' })).toBe(false);
    expect(matchesFilters(ROW, { channel: 'web' })).toBe(true);
    expect(matchesFilters(ROW, { channel: 'ivr' })).toBe(false);
    expect(toQuery({ channel: 'ivr' })).toEqual({ channel: 'ivr' });
  });

  test('departure time range, including over midnight', () => {
    expect(matchesFilters(ROW, { departureTimeFrom: '23:00', departureTimeTo: '23:15' })).toBe(true);
    expect(matchesFilters(ROW, { departureTimeFrom: '23:16' })).toBe(false);
    expect(matchesFilters(ROW, { departureTimeTo: '23:14' })).toBe(false);
    expect(matchesFilters(ROW, { departureTimeFrom: '22:00', departureTimeTo: '02:00' })).toBe(true);
    expect(matchesFilters(ROW, { departureTimeFrom: '23:30', departureTimeTo: '02:00' })).toBe(false);
  });
});

describe('excel', () => {
  test('file name has the export date', () => {
    expect(exportFileName({ now: dayjs('2026-12-09') })).toBe('תלונות_09-12-2026.xlsx');
    expect(exportFileName({ page: 3, now: dayjs('2026-12-09') })).toBe('תלונות_עמוד-3_09-12-2026.xlsx');
  });

  test('workbook: RTL sheet, Hebrew headers, same text as the table', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const buffer = await buildWorkbook([ROW]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const sheet = wb.getWorksheet('תלונות');
    expect(sheet.views[0].rightToLeft).toBe(true);
    expect(sheet.getRow(1).values.slice(1)).toEqual(DETAIL_COLUMNS.map((c) => c.label));
    expect(sheet.getRow(2).values.slice(1)).toEqual([
      '012345678', '050-1234567', '052-9876543', '09/12/2026 08:42', '08/12/2026',
      '21154, תחנה מרכזית ירושלים', '480', 'אגד', '1, מוצא', '2, יעד', '23:15', 'יציאה מאוחרת', '23:50',
      'אתר', 'דוד כהן', 'visitor@example.com',
    ]);
  });
});
