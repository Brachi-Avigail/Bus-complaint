import * as complaintsService from '../services/adminComplaints.service.js';
import { onComplaintCreated } from '../services/complaintEvents.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Controllers handle req/res only; all data logic lives in the service layer

export const list = asyncHandler(async (req, res) => {
  const data = await complaintsService.listComplaints(req.query);
  res.status(200).json({ success: true, data });
});

export const exportAll = asyncHandler(async (req, res) => {
  const data = await complaintsService.exportComplaints(req.query);
  res.status(200).json({ success: true, data });
});

export const filterOptions = asyncHandler(async (req, res) => {
  const data = await complaintsService.getFilterOptions();
  res.status(200).json({ success: true, data });
});

export const since = asyncHandler(async (req, res) => {
  const data = await complaintsService.complaintsSince(req.query.afterId);
  res.status(200).json({ success: true, data });
});

// Server-Sent Events: open dashboards at a time (all admins together)
export const MAX_STREAMS = 100;
const HEARTBEAT_MS = 25 * 1000;
let openStreams = 0;

/**
 * GET /api/complaints/stream (text/event-stream). Events:
 *   ready      connection is open
 *   complaint  a new complaint, data = the row in the same shape as GET /api/complaints rows
 *   expired    the login token ran out; the stream then closes
 *   ping       heartbeat every 25 s: keeps proxies from closing an idle connection, and lets
 *              the client notice a stream that went silent (a proxy can leave it open after
 *              the server restarts, without any error reaching the browser)
 */
export const stream = (req, res) => {
  if (openStreams >= MAX_STREAMS) {
    return res.status(503).json({ success: false, message: 'Too many live connections' });
  }
  openStreams += 1;

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // nginx: do not buffer the stream
  });
  res.flushHeaders();

  const send = (event, data, id) => {
    let msg = `event: ${event}\n`;
    if (id !== undefined) msg += `id: ${id}\n`;
    msg += `data: ${JSON.stringify(data)}\n\n`;
    res.write(msg);
  };

  send('ready', { at: new Date().toISOString() });
  const unsubscribe = onComplaintCreated((row) => send('complaint', row, row.id));
  const heartbeat = setInterval(() => send('ping', {}), HEARTBEAT_MS);

  // The token was checked when the stream opened; close it when the token expires
  const msLeft = Math.max(0, req.admin.exp * 1000 - Date.now());
  const expiry = setTimeout(() => {
    send('expired', {});
    res.end();
  }, Math.min(msLeft, 2 ** 31 - 1));

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    openStreams -= 1;
    unsubscribe();
    clearInterval(heartbeat);
    clearTimeout(expiry);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
};
