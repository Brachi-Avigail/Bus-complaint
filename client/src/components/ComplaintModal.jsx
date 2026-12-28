import { useEffect, useRef } from 'react';
import { DETAIL_COLUMNS } from '../utils/columns.js';
import { EMPTY, formatTime } from '../utils/format.js';
import { isLateDeparture } from '../utils/reasons.js';
import { ReasonTag } from './ReasonTag.jsx';

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Details of one complaint: the same fields as the table, larger.
 * For a late departure, also when the bus should have reached the stop (planned).
 * Closes with X, a click outside, or Esc; focus returns to the row.
 */
export function ComplaintModal({ row, onClose }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
        // Keep the keyboard focus inside the window
        const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('modal-open');
      previous?.focus?.();
    };
  }, [onClose]);

  const late = isLateDeparture(row);

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="complaint-modal-title" ref={dialogRef}>
        <header className="modal-head">
          <h2 id="complaint-modal-title">פרטי תלונה</h2>
          <button type="button" className="modal-close" aria-label="סגירה" onClick={onClose} ref={closeRef}>
            ×
          </button>
        </header>
        <dl className="modal-body">
          {DETAIL_COLUMNS.map((c) => (
            <div key={c.key} className={c.key.endsWith('Stop') || c.key.startsWith('contact') ? 'wide' : undefined}>
              <dt>{c.label}</dt>
              <dd>{c.key === 'reason' ? <ReasonTag reason={row.reason} /> : c.text(row)}</dd>
            </div>
          ))}
          {late && (
            <div>
              <dt>שעת הגעה מתוכננת לתחנה</dt>
              <dd>{row.plannedArrivalAt ? formatTime(row.plannedArrivalAt) : EMPTY}</dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  );
}
