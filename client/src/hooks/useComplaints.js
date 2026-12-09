import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchComplaints } from '../api/complaints.js';

/**
 * Loads one page of complaints for the given query. A newer query cancels the older one,
 * so a slow answer never replaces a newer one.
 *   status: 'loading' (first load or after an error) | 'refreshing' (rows stay visible) | 'ready' | 'error'
 *   refresh(): reload quietly, keeping the current rows on screen (live updates)
 */
export function useComplaints({ filters, sort, page, pageSize, reloadKey }) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const controllerRef = useRef(null);
  const hasDataRef = useRef(false);

  const load = useCallback(
    async (quiet) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      if (!quiet) setStatus(hasDataRef.current ? 'refreshing' : 'loading');
      try {
        const result = await fetchComplaints({ filters, sort, page, pageSize, signal: controller.signal });
        if (controller.signal.aborted) return;
        hasDataRef.current = true;
        setData(result);
        setError(null);
        setStatus('ready');
      } catch (err) {
        if (err.name === 'AbortError' || controller.signal.aborted) return;
        if (err.status === 401) return; // the login screen takes over
        setError(err);
        setStatus('error');
      }
    },
    // filters/sort are new objects only when they change (state in the page)
    [filters, sort, page, pageSize]
  );

  useEffect(() => {
    load(false);
    return () => controllerRef.current?.abort();
  }, [load, reloadKey]);

  const refresh = useCallback(() => load(true), [load]);
  const retry = useCallback(() => load(false), [load]);

  return { data, status, error, refresh, retry };
}
