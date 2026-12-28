// All IVR voice prompts (Hebrew) in one place.
// Each message is an array of sentences. Every sentence becomes a separate "t-" part (TTS), or an
// "f-" part when it has a recording in ivrRecordings.js: changing a recorded sentence here turns it
// back to TTS until the key there is changed too.
// Do not use "." or "-" inside a sentence (Yemot treats them as separators).
// Values that change go in dynamic(), inside a phrase() with the fixed pieces around them.
// Write numbers as words ("אחת", not "1") so the TTS reads them naturally.
import { dynamic, phrase } from '../utils/yemotResponse.js';

const DIGIT_WORDS = ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'];

export const ivrMessages = Object.freeze({
  welcome: ['שלום וברוכים הבאים למערכת תלונות אוטובוסים'],
  enterId: ['נא הקש מספר תעודת זהות ולסיום הקש סולמית'],
  reenterId: ['הקש שוב תעודת זהות ולסיום הקש סולמית'],
  invalidId: ['מספר תעודת הזהות שהוקש אינו תקין', 'נא נסה שוב'],
  enterDate: [
    'נא הקש את התאריך בו קרתה הבעיה',
    'אם הבעיה הייתה היום הקש אחת',
    'אחרת הקש יום וחודש בארבע ספרות',
    'ולאחר מכן הקש סולמית',
  ],
  reenterDate: [
    'הקש שוב את התאריך',
    'אם הבעיה הייתה היום הקש אחת',
    'אחרת הקש יום וחודש בארבע ספרות',
    'ולאחר מכן הקש סולמית',
  ],
  invalidDate: ['התאריך שהוקש אינו תקין', 'נא נסה שוב'],
  dateOutOfRange: ['ניתן לדווח על תקלה עד שלושים יום אחורה', 'נא נסה שוב'],
  enterStation: ['נא הקש את מספר התחנה בה המתנת לאוטובוס ולסיום הקש סולמית'],
  reenterStation: ['הקש שוב מספר תחנה ולסיום הקש סולמית'],
  invalidStation: ['מספר התחנה שהוקש אינו תקין', 'נא נסה שוב'],
  stationNotFound: ['מספר התחנה שהוקש לא נמצא', 'נא נסה שוב'],
  enterLine: ['נא הקש את מספר הקו ולאחריו הקש סולמית'],
  reenterLine: ['הקש שוב את מספר הקו ולאחריו הקש סולמית'],
  invalidLine: ['מספר הקו שהוקש אינו תקין', 'נא נסה שוב'],
  // "קו 999 אינו עובר בתחנה מחלף חמד. נא נסה שוב"
  lineNotAtStation: (line, stopName) => [
    phrase('קו', dynamic(line), 'אינו עובר בתחנה', dynamic(stopName)),
    'נא נסה שוב',
  ],
  enterTime: [
    'נא הקש את שעת היציאה המתוכננת של האוטובוס מתחנת המוצא',
    'שעות ודקות בארבע ספרות ולאחריו הקש סולמית',
  ],
  reenterTime: ['הקש שוב את שעת היציאה', 'שעות ודקות בארבע ספרות ולאחריו הקש סולמית'],
  invalidTime: ['השעה שהוקשה אינה תקינה', 'נא נסה שוב'],
  timeInFuture: ['השעה שהוקשה עדיין לא הגיעה', 'נא נסה שוב'],
  // No schedule for the incident date and no same-weekday substitute: played, then hang up.
  // After the summary (a change), followed by reenterDate instead of hanging up.
  scheduleUnavailable: ['מצטערים', 'אין מידע כרגע על התאריך שהוזן'],
  // "אין נסיעה לקו 480 מכיוון <origin> לכיוון <destination> בשעה 14:05. נא נסה שוב"
  // ends: { from, to } of the line at the station, or null when it has several directions there
  noTripAtTime: (line, ends, time) => [
    ends
      ? phrase(
          'אין נסיעה לקו',
          dynamic(line),
          'מכיוון',
          dynamic(ends.from),
          'לכיוון',
          dynamic(ends.to),
          'בשעה',
          dynamic(time)
        )
      : phrase('אין נסיעה לקו', dynamic(line), 'בשעה', dynamic(time)),
    'נא נסה שוב',
  ],
  // Several directions left at that time: "לנסיעה לכיוון <destination> הקש אחת" ...
  chooseDirection: (destinations) =>
    destinations.map((to, i) =>
      phrase('לנסיעה לכיוון', dynamic(to), 'הקש', dynamic(DIGIT_WORDS[i + 1]))
    ),
  towards: (destination) => phrase('לכיוון', dynamic(destination)),
  // Followed by the list of active reasons: "<description> הקש" + the code digit by digit
  enterReason: ['נא הקש מספר סיבת התלונה ובסיום הקש סולמית'],
  reenterReason: ['הקש שוב מספר סיבת התלונה ובסיום הקש סולמית'],
  invalidReason: ['מספר הסיבה שהוקש אינו תקין', 'נא נסה שוב'],
  reasonOption: (description) => phrase(dynamic(description), 'הקש'),
  // Late departure only: when the bus actually reached the caller's station
  enterArrival: [
    'נא הקש את שעת הגעת האוטובוס לתחנה',
    'שעות ודקות בארבע ספרות ולאחריו הקש סולמית',
  ],
  reenterArrival: ['הקש שוב את שעת ההגעה', 'שעות ודקות בארבע ספרות ולאחריו הקש סולמית'],
  invalidArrival: ['השעה שהוקשה אינה תקינה', 'נא נסה שוב'],
  arrivalInFuture: ['השעה שהוקשה עדיין לא הגיעה', 'נא נסה שוב'],
  // Summary of everything keyed, played once before the menu (one read):
  // "<summaryIntro> <label> <value> ... <summaryMenu>". Each label is followed by its value.
  summaryIntro: ['להלן הפרטים שהקשת'],
  summaryLabels: Object.freeze({
    id: 'מספר תעודת זהות', // followed by the ID digit by digit
    date: 'תאריך',
    station: 'תחנה',
    line: 'קו',
    time: 'שעת יציאה', // followed by the time and, when known, towards(<destination>)
    reason: 'סיבת התלונה',
    arrival: 'שעת הגעה', // late departure only
  }),
  // Menu after the summary. The arrival option (9) only for a late departure.
  summaryMenu: (withArrival) => [
    'לאישור ושליחת התלונה הקש אחת',
    'להקשה מחודשת של כל הפרטים הקש שתיים',
    'לשינוי מספר תעודת הזהות הקש שלוש',
    'לשינוי התאריך הקש ארבע',
    'לשינוי התחנה הקש חמש',
    'לשינוי מספר הקו הקש שש',
    'לשינוי שעת היציאה הקש שבע',
    'לשינוי סיבת התלונה הקש שמונה',
    ...(withArrival ? ['לשינוי שעת ההגעה הקש תשע'] : []),
  ],
  detailsReceived: ['תודה', 'הפרטים התקבלו'],
  // The same complaint is already stored (another call): played, then hang up
  duplicateComplaint: ['תלונה זו כבר הוגשה בעבר', 'תודה שפנית אלינו ולהתראות'],
  // The complaint could not be stored (database error)
  saveFailed: ['אירעה שגיאה ולא הצלחנו לשמור את התלונה', 'נא נסה שוב מאוחר יותר'],
  // First request of a call from a hidden or unrecognized number: no complaint can be stored
  phoneNotIdentified: ['לא ניתן להגיש תלונה ממספר חסוי או לא מזוהה', 'נא התקשר ממספר מזוהה'],
  tooManyAttempts: ['מספר הניסיונות הסתיים', 'תודה שפנית אלינו ולהתראות'],
  error: ['אירעה שגיאה במערכת', 'נא נסה שוב מאוחר יותר'],
});
