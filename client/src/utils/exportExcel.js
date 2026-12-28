import dayjs from 'dayjs';
import { DETAIL_COLUMNS } from './columns.js';

/** 'תלונות_09-12-2026.xlsx'; a page export adds the page: 'תלונות_עמוד-3_09-12-2026.xlsx' */
export const exportFileName = ({ page, now = dayjs() } = {}) =>
  `תלונות${page ? `_עמוד-${page}` : ''}_${now.format('DD-MM-YYYY')}.xlsx`;

/**
 * Builds the Excel workbook: the table columns in the same order (plus the contact details), Hebrew headers,
 * the same text as the table, sheet right-to-left, header row frozen.
 * ExcelJS is loaded only when exporting (it is large).
 * @returns {Promise<ArrayBuffer>}
 */
export async function buildWorkbook(rows) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('תלונות', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = DETAIL_COLUMNS.map((c) => ({ header: c.label, key: c.key, width: c.width }));
  for (const row of rows) {
    sheet.addRow(Object.fromEntries(DETAIL_COLUMNS.map((c) => [c.key, c.text(row)])));
  }
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3D7A' } };
  header.alignment = { vertical: 'middle', horizontal: 'right' };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: DETAIL_COLUMNS.length } };
  return workbook.xlsx.writeBuffer();
}

/** Builds the workbook and lets the browser download it. */
export async function downloadExcel(rows, options) {
  const buffer = await buildWorkbook(rows);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(options);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
