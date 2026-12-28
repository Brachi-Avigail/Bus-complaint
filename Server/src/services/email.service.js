import { env } from '../config/env.js';

// Receipt by email, through the HTTPS API of Resend (https://resend.com/docs/api-reference/emails):
// free Render services cannot open SMTP ports. Off until MAIL_API_KEY and MAIL_FROM are set.
const SEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

export const isEmailEnabled = () => Boolean(env.MAIL_API_KEY && env.MAIL_FROM);

const dateText = (iso) => iso.slice(0, 10).split('-').reverse().join('.');

/**
 * Text of the receipt. The address is not verified and may belong to someone else, so there is
 * no ID, phone or name in it.
 */
export const receiptText = ({ complaintId, line, stopName, plannedDepartureAt, reason }) =>
  [
    'שלום,',
    '',
    'התלונה התקבלה.',
    `מספר התלונה: ${complaintId}`,
    '',
    `קו: ${line}`,
    `תחנה: ${stopName}`,
    `יציאה מתחנת המוצא: ${dateText(plannedDepartureAt)} בשעה ${plannedDepartureAt.slice(11, 16)}`,
    `סיבת התלונה: ${reason}`,
    '',
    'הודעה זו נשלחה אוטומטית. אם לא הגשת תלונה, אפשר להתעלם ממנה.',
  ].join('\n');

/**
 * Sends the receipt. Never rejects: the complaint is already stored. No retry.
 * Logs never hold the address or the provider's text (it may repeat the address).
 * @returns {Promise<boolean>} sent
 */
export const sendComplaintReceipt = async (to, complaint) => {
  if (!isEmailEnabled()) return false;
  try {
    const res = await fetch(SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.MAIL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM,
        to: [to],
        subject: `התלונה התקבלה, מספר ${complaint.complaintId}`,
        text: receiptText(complaint),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return true;
    console.error('[email] receipt not sent:', JSON.stringify({ complaintId: complaint.complaintId, status: res.status }));
  } catch (err) {
    console.error('[email] receipt not sent:', JSON.stringify({ complaintId: complaint.complaintId, error: err?.name }));
  }
  return false;
};
