import { useState } from 'react';
import { ExcelIcon } from './Icons.jsx';
import { fetchAllComplaints } from '../api/complaints.js';
import { downloadExcel } from '../utils/exportExcel.js';
import { useToast } from './Toasts.jsx';

/** "ייצוא כל התוצאות" (every filtered complaint) and "ייצוא העמוד הנוכחי" (the rows on screen). */
export function ExportButtons({ filters, sort, pageRows, page, total, disabled }) {
  const [busy, setBusy] = useState(null); // 'all' | 'page' | null
  const toast = useToast();

  const run = async (kind) => {
    setBusy(kind);
    try {
      if (kind === 'all') {
        const result = await fetchAllComplaints({ filters, sort });
        await downloadExcel(result.rows);
        if (result.truncated) {
          toast.show(`יוצאו ${result.rows.length.toLocaleString('he-IL')} תלונות ראשונות מתוך ${result.total.toLocaleString('he-IL')}`, { type: 'warning' });
        }
      } else {
        await downloadExcel(pageRows, { page });
      }
    } catch (err) {
      if (err.status !== 401) toast.show('הייצוא נכשל, נסה שוב', { type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const none = disabled || !total;
  return (
    <div className="exports">
      <button type="button" className="btn primary" disabled={none || busy !== null} onClick={() => run('all')}>
        <ExcelIcon />
        {busy === 'all' ? 'מייצא…' : 'ייצוא כל התוצאות'}
      </button>
      <button type="button" className="btn" disabled={none || !pageRows.length || busy !== null} onClick={() => run('page')}>
        <ExcelIcon />
        {busy === 'page' ? 'מייצא…' : 'ייצוא העמוד הנוכחי'}
      </button>
    </div>
  );
}
