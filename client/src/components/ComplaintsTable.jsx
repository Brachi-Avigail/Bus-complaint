import { COLUMNS } from '../utils/columns.js';
import { EMPTY, formatDateTime } from '../utils/format.js';
import { ReasonTag } from './ReasonTag.jsx';

const SKELETON_ROWS = 8;

function SortHeader({ column, sort, onSort }) {
  const active = sort.sortBy === column.key;
  const ariaSort = active ? (sort.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th scope="col" aria-sort={ariaSort} className={active ? 'sorted' : undefined}>
      <button type="button" className="th-btn" onClick={() => onSort(column.key)}>
        {column.label}
        <span className="sort-arrow" aria-hidden="true">
          {active ? (sort.sortDir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
    </th>
  );
}

function Cell({ column, row }) {
  if (column.key === 'reason') return <td><ReasonTag reason={row.reason} /></td>;
  const text = column.text(row);
  const classes = [column.numeric && 'num', text === EMPTY && 'empty'].filter(Boolean).join(' ');
  if (column.key === 'line') return <td><span className="line-badge">{text}</span></td>;
  return <td className={classes || undefined}>{text}</td>;
}

/**
 * Complaints table. Click a header to sort; click (or Enter on) a row for the details window.
 * status: 'loading' | 'refreshing' | 'ready' | 'error'
 */
export function ComplaintsTable({ rows, status, sort, onSort, onOpen, highlighted, onRetry }) {
  const busy = status === 'loading' || status === 'refreshing';

  let body;
  if (status === 'loading') {
    body = Array.from({ length: SKELETON_ROWS }, (_, i) => (
      <tr key={i} className="skeleton-row" aria-hidden="true">
        {COLUMNS.map((c) => (
          <td key={c.key}><span className="skeleton" /></td>
        ))}
      </tr>
    ));
  } else if (status === 'error') {
    body = (
      <tr>
        <td colSpan={COLUMNS.length} className="state-cell">
          <div className="state" role="alert">
            <p>אירעה שגיאה בטעינת התלונות. ייתכן שהשרת אינו זמין כרגע.</p>
            <button type="button" className="btn primary" onClick={onRetry}>נסה שוב</button>
          </div>
        </td>
      </tr>
    );
  } else if (!rows.length) {
    body = (
      <tr>
        <td colSpan={COLUMNS.length} className="state-cell">
          <div className="state">
            <p>לא נמצאו תלונות התואמות לסינון</p>
          </div>
        </td>
      </tr>
    );
  } else {
    body = rows.map((row) => (
      <tr
        key={row.id}
        tabIndex={0}
        className={highlighted.has(row.id) ? 'is-new' : undefined}
        onClick={(e) => onOpen(row, e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(row, e.currentTarget);
          }
        }}
        aria-label={`תלונה מתאריך ${formatDateTime(row.submittedAt)}, לחץ לפרטים`}
      >
        {COLUMNS.map((c) => (
          <Cell key={c.key} column={c} row={row} />
        ))}
      </tr>
    ));
  }

  return (
    <div className="table-wrap" aria-busy={busy}>
      {status === 'refreshing' && <div className="progress" aria-hidden="true" />}
      <table>
        <caption className="sr-only">טבלת תלונות. לחיצה על כותרת ממיינת, לחיצה על שורה פותחת את פרטי התלונה.</caption>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <SortHeader key={c.key} column={c} sort={sort} onSort={onSort} />
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );
}
