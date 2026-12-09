const PAGE_SIZES = [10, 20, 50];

// Page numbers around the current one: 1 … 4 5 [6] 7 8 … 20
const pageList = (page, totalPages) => {
  const pages = new Set([1, totalPages]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= totalPages) pages.add(p);
  const sorted = [...pages].sort((a, b) => a - b);
  const out = [];
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1] > 1) out.push(`gap-${p}`);
    out.push(p);
  });
  return out;
};

export function Pagination({ page, pageSize, total, totalPages, onPage, onPageSize }) {
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(page * pageSize, total);
  return (
    <nav className="pager" aria-label="חלוקה לעמודים">
      <span className="pager-info">
        עמוד <b>{page}</b> מתוך <b>{totalPages}</b> · מציג <b>{from}–{to}</b> מתוך <b>{total.toLocaleString('he-IL')}</b> תלונות
      </span>
      <div className="pages">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="לעמוד הקודם">›</button>
        {pageList(page, totalPages).map((p) =>
          typeof p === 'string' ? (
            <span key={p} className="pages-gap" aria-hidden="true">…</span>
          ) : (
            <button
              key={p}
              type="button"
              className={p === page ? 'current' : undefined}
              aria-current={p === page ? 'page' : undefined}
              aria-label={`עמוד ${p}`}
              onClick={() => onPage(p)}
            >
              {p}
            </button>
          )
        )}
        <button type="button" onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label="לעמוד הבא">‹</button>
      </div>
      <label className="pager-size">
        שורות בעמוד
        <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
          {PAGE_SIZES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </label>
    </nav>
  );
}
