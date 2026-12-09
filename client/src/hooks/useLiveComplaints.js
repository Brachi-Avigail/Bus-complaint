import { useEffect, useRef, useState } from 'react';
import { complaintsStreamUrl, fetchComplaintsSince } from '../api/complaints.js';
import { me } from '../api/auth.js';

export const POLL_INTERVAL_MS = 30 * 1000;
// Reconnect attempts after a dropped stream: 5 s, 10 s, 20 s, then every 30 s
const RECONNECT_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];
// The server sends "ping" every 25 s. A stream silent for longer counts as dropped: a proxy
// can keep the browser's connection open after the server went away, with no error event.
export const SILENCE_LIMIT_MS = 60 * 1000;

/**
 * Live new complaints while signed in.
 *   - Server-Sent Events (GET /api/complaints/stream; the cookie authenticates it).
 *   - When the stream drops (an error, or no event for 60 seconds): a check every 30 seconds (GET /api/complaints/since), and at the
 *     same time attempts to reconnect. Once the stream is back the checks stop, after one
 *     last catch-up for complaints stored while it was down.
 *   - Each complaint is delivered once (ids already seen are skipped).
 *   - Everything is closed when `enabled` turns false (sign out) or on unmount.
 * @param {{ enabled: boolean, onComplaint: (row) => void, onExpired: () => void }} options
 * @returns {'connecting' | 'live' | 'polling'}
 */
export function useLiveComplaints({ enabled, onComplaint, onExpired }) {
  const [mode, setMode] = useState('connecting');
  const handlers = useRef({ onComplaint, onExpired });
  handlers.current = { onComplaint, onExpired };

  useEffect(() => {
    if (!enabled) return undefined;

    let disposed = false;
    let source = null;
    let pollTimer = null;
    let reconnectTimer = null;
    let silenceTimer = null;
    let attempts = 0;
    let lastId = null; // largest complaint id already known
    const seen = new Set();

    const deliver = (row) => {
      if (disposed || !row || seen.has(row.id)) return;
      seen.add(row.id);
      if (lastId === null || row.id > lastId) lastId = row.id;
      handlers.current.onComplaint(row);
    };

    // Complaints stored after lastId (while the stream was down)
    const catchUp = async () => {
      if (lastId === null) {
        lastId = (await fetchComplaintsSince()).lastId;
        return;
      }
      const { rows } = await fetchComplaintsSince(lastId);
      rows.forEach(deliver);
    };

    const startPolling = () => {
      if (pollTimer || disposed) return;
      setMode('polling');
      catchUp().catch(() => {});
      pollTimer = setInterval(() => catchUp().catch(() => {}), POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      clearInterval(pollTimer);
      pollTimer = null;
    };

    const scheduleReconnect = () => {
      clearTimeout(reconnectTimer);
      const delay = RECONNECT_DELAYS_MS[Math.min(attempts, RECONNECT_DELAYS_MS.length - 1)];
      attempts += 1;
      reconnectTimer = setTimeout(connect, delay);
    };

    // Stream dropped (error event or silence): checks every 30 s, and reconnect
    const dropStream = () => {
      clearTimeout(silenceTimer);
      source?.close(); // reconnecting is handled here, not by the browser
      if (disposed) return;
      startPolling();
      // A 401 (signed out elsewhere, token expired) signs out through the API layer
      me().catch(() => {});
      scheduleReconnect();
    };

    // Any event proves the stream is alive; silence past the limit drops it
    const resetSilence = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(dropStream, SILENCE_LIMIT_MS);
    };

    function connect() {
      if (disposed) return;
      source = new EventSource(complaintsStreamUrl(), { withCredentials: true });
      resetSilence();

      source.addEventListener('ping', resetSilence);

      source.addEventListener('ready', () => {
        resetSilence();
        attempts = 0;
        stopPolling();
        setMode('live');
        catchUp().catch(() => {});
      });

      source.addEventListener('complaint', (event) => {
        resetSilence();
        try {
          deliver(JSON.parse(event.data));
        } catch {
          // A malformed event is ignored; the next check catches the complaint anyway
        }
      });

      source.addEventListener('expired', () => {
        clearTimeout(silenceTimer);
        source.close();
        handlers.current.onExpired();
      });

      source.onerror = dropStream;
    }

    // The last known id first, so nothing stored from now on is missed
    catchUp()
      .catch(() => {})
      .finally(connect);

    return () => {
      disposed = true;
      source?.close();
      stopPolling();
      clearTimeout(reconnectTimer);
      clearTimeout(silenceTimer);
    };
  }, [enabled]);

  return mode;
}
