import { EventEmitter } from 'node:events';
import { getComplaintRow, invalidateFilterOptions } from './adminComplaints.service.js';

// In-process bus for "a complaint was stored". The IVR publishes, the SSE endpoint
// (GET /api/complaints/stream) listens. One server process only: with several
// instances, each instance tells only its own dashboards (see README).
const bus = new EventEmitter();
bus.setMaxListeners(0); // one listener per open dashboard; the SSE route caps the count

const EVENT = 'complaint-created';

export const onComplaintCreated = (listener) => {
  bus.on(EVENT, listener);
  return () => bus.off(EVENT, listener);
};

export const listenerCount = () => bus.listenerCount(EVENT);

/**
 * Reads the new complaint in table-row shape and sends it to every open dashboard.
 * Never rejects and is not awaited by the IVR: the caller's answer is not delayed.
 * Does nothing (no database read) when no dashboard is open.
 */
export const publishComplaintCreated = (complaintId) => {
  invalidateFilterOptions();
  if (listenerCount() === 0) return Promise.resolve();
  return getComplaintRow(complaintId)
    .then((row) => {
      if (row) bus.emit(EVENT, row);
    })
    .catch((err) => {
      console.error('[complaints] live update failed:', err?.message ?? err);
    });
};
