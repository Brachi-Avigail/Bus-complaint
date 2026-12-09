// Fixed color per complaint reason (by reason id), the same in charts, tags and everywhere else.
//   color: rings and dots; text: readable text on the light tag background (contrast >= 4.5:1)
const REASON_COLORS = {
  1: { color: '#D64541', text: '#A52A26' }, // אי יציאה
  2: { color: '#E8A100', text: '#7A5300' }, // יציאה מאוחרת
  3: { color: '#2F6BD8', text: '#1F4FA8' }, // דילוג על תחנה
};
// Reasons added to the table later get these, in order of id
const EXTRA_COLORS = [
  { color: '#7B4FD6', text: '#5A35A8' },
  { color: '#1B998B', text: '#11695F' },
  { color: '#8D6E63', text: '#5D4037' },
];

// Complaint reason that has an arrival time at the stop (complaints_arrival_times_by_reason in db/complaints.sql)
export const LATE_DEPARTURE_REASON_ID = 2;

export const reasonColors = (reasonId) =>
  REASON_COLORS[reasonId] ?? EXTRA_COLORS[Math.abs(Number(reasonId) || 0) % EXTRA_COLORS.length];

export const isLateDeparture = (row) => row?.reason?.id === LATE_DEPARTURE_REASON_ID;
