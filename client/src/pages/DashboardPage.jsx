import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { fetchFilterOptions } from '../api/complaints.js';
import { useComplaints } from '../hooks/useComplaints.js';
import { useLiveComplaints } from '../hooks/useLiveComplaints.js';
import { defaultFilters, matchesFilters, TEXT_FILTERS } from '../utils/filters.js';
import { DEFAULT_SORT, DESC_FIRST } from '../utils/columns.js';
import { Header } from '../components/Header.jsx';
import { ChartsPanel } from '../components/ChartsPanel.jsx';
import { FilterBar } from '../components/FilterBar.jsx';
import { ExportButtons } from '../components/ExportButtons.jsx';
import { ComplaintsTable } from '../components/ComplaintsTable.jsx';
import { Pagination } from '../components/Pagination.jsx';
import { ComplaintModal } from '../components/ComplaintModal.jsx';
import { useToast } from '../components/Toasts.jsx';

const TEXT_DEBOUNCE_MS = 400;
const HIGHLIGHT_MS = 5000;
const EMPTY_OPTIONS = { lines: [], operators: [], reasons: [] };

export default function DashboardPage() {
  const { user, status: authStatus, logout } = useAuth();
  const toast = useToast();

  // form = what the fields show; applied = what the table is filtered by
  const [form, setForm] = useState(defaultFilters);
  const [applied, setApplied] = useState(form);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [reloadKey, setReloadKey] = useState(0);
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [selected, setSelected] = useState(null);
  const [highlighted, setHighlighted] = useState(() => new Set());
  const debounceRef = useRef(null);

  const { data, status, refresh, retry } = useComplaints({ filters: applied, sort, page, pageSize, reloadKey });

  const loadOptions = useCallback(() => {
    fetchFilterOptions()
      .then(setOptions)
      .catch(() => {}); // the lists stay as they were; the table shows its own errors
  }, []);
  useEffect(loadOptions, [loadOptions]);
  useEffect(() => () => clearTimeout(debounceRef.current), []);

  // Every filter change returns to page 1
  const apply = useCallback((next) => {
    setApplied(next);
    setPage(1);
  }, []);

  const changeFilter = (name, value) => {
    const next = { ...form, [name]: value };
    setForm(next);
    clearTimeout(debounceRef.current);
    if (TEXT_FILTERS.has(name)) debounceRef.current = setTimeout(() => apply(next), TEXT_DEBOUNCE_MS);
    else apply(next);
  };

  const applyNow = () => {
    clearTimeout(debounceRef.current);
    apply(form);
    setReloadKey((k) => k + 1);
  };

  const clearFilters = () => {
    clearTimeout(debounceRef.current);
    const fresh = defaultFilters();
    setForm(fresh);
    apply(fresh);
  };

  const changeSort = (key) => {
    setSort((s) =>
      s.sortBy === key
        ? { sortBy: key, sortDir: s.sortDir === 'asc' ? 'desc' : 'asc' }
        : { sortBy: key, sortDir: DESC_FIRST.has(key) ? 'desc' : 'asc' }
    );
    setPage(1);
  };

  // Live: always a toast; into the table and charts only when it matches the filters
  const appliedRef = useRef(applied);
  appliedRef.current = applied;
  const onComplaint = useCallback(
    (row) => {
      toast.show('התקבלה תלונה חדשה', { type: 'success' });
      loadOptions(); // a new line or operator may have appeared
      if (!matchesFilters(row, appliedRef.current)) return;
      setHighlighted((set) => new Set(set).add(row.id));
      setTimeout(() => {
        setHighlighted((set) => {
          const next = new Set(set);
          next.delete(row.id);
          return next;
        });
      }, HIGHLIGHT_MS);
      refresh(); // the server puts it in its place by the current sort, and recounts
    },
    [toast, loadOptions, refresh]
  );

  const liveMode = useLiveComplaints({
    enabled: authStatus === 'in',
    onComplaint,
    onExpired: useCallback(() => {
      // The token ran out: the next request answers 401 and the auth layer signs out
      refresh();
    }, [refresh]),
  });

  const closeModal = useCallback(() => setSelected(null), []);

  // Page beyond the last one (e.g. after a filter): go to the last page
  const totalPages = data?.totalPages ?? 1;
  useEffect(() => {
    if (status === 'ready' && page > totalPages) setPage(totalPages);
  }, [status, page, totalPages]);

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;

  return (
    <div className="dash">
      <Header username={user?.username} liveMode={liveMode} onLogout={logout} />

      <ChartsPanel stats={data?.stats} loading={status === 'loading'} />

      <FilterBar value={form} options={options} onChange={changeFilter} onApply={applyNow} onClear={clearFilters} />

      <section className="toolbar">
        <p className="count" aria-live="polite">
          {status === 'loading' ? 'טוען…' : <>נמצאו <b>{total.toLocaleString('he-IL')}</b> תלונות</>}
        </p>
        <ExportButtons
          filters={applied}
          sort={sort}
          pageRows={rows}
          page={page}
          total={total}
          disabled={status !== 'ready'}
        />
      </section>

      <section className="card table-card" aria-label="תלונות">
        <ComplaintsTable
          rows={rows}
          status={status}
          sort={sort}
          onSort={changeSort}
          onOpen={setSelected}
          highlighted={highlighted}
          onRetry={retry}
        />
        {status !== 'error' && total > 0 && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            totalPages={totalPages}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        )}
      </section>

      {selected && <ComplaintModal row={selected} onClose={closeModal} />}
    </div>
  );
}
