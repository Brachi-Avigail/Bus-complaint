// All IVR voice prompts (Hebrew TTS) in one place.
// Each message is an array of sentences. Every sentence becomes a separate "t-" part,
// so do not use "." or "-" inside a sentence (Yemot treats them as separators).
// Write numbers as words ("אחת", not "1") so the TTS reads them naturally.
const DIGIT_WORDS = ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'];

export const ivrMessages = Object.freeze({
  welcome: ['שלום וברוכים הבאים למערכת תלונות אוטובוסים'],
  enterId: ['נא הקש מספר תעודת זהות ולסיום הקש סולמית'],
  reenterId: ['הקש שוב תעודת זהות ולסיום הקש סולמית'],
  invalidId: ['מספר תעודת הזהות שהוקש אינו תקין', 'נא נסה שוב'],
  // Played around the keyed ID: "<confirmPrefix> 0 3 9 ... <confirmOptions>"
  confirmPrefix: ['מספר תעודת הזהות שהוקש הינו'],
  confirmOptions: ['לאישור הקש אחת', 'לשינוי הקש שתיים'],
  idReceived: ['תודה', 'מספר תעודת הזהות שלך התקבל'],
  enterDate: ['נא הקש את התאריך בו קרתה הבעיה', 'יום וחודש בארבע ספרות ולאחריו הקש סולמית'],
  reenterDate: ['הקש שוב את התאריך', 'יום וחודש בארבע ספרות ולאחריו הקש סולמית'],
  invalidDate: ['התאריך שהוקש אינו תקין', 'נא נסה שוב'],
  dateOutOfRange: ['ניתן לדווח על תקלה עד שלושים יום אחורה', 'נא נסה שוב'],
  // Played before the date: "<dateConfirmPrefix> 15 בנובמבר 2026 <confirmOptions>"
  dateConfirmPrefix: ['התאריך שהוקש הוא'],
  enterStation: ['אנא הקש את מספר התחנה של התחנה בה המתנת לאוטובוס ולסיום הקש סולמית'],
  reenterStation: ['הקש שוב מספר תחנה ולסיום הקש סולמית'],
  invalidStation: ['מספר התחנה שהוקש אינו תקין', 'נא נסה שוב'],
  stationNotFound: ['מספר התחנה שהוקש לא נמצא', 'נא נסה שוב'],
  // Played before the stop name: "<stationConfirmPrefix> <stop name> <confirmOptions>"
  stationConfirmPrefix: ['התחנה שהוקשה היא'],
  enterLine: ['נא הקש את מספר הקו ולאחריו הקש סולמית'],
  reenterLine: ['הקש שוב את מספר הקו ולאחריו הקש סולמית'],
  invalidLine: ['מספר הקו שהוקש אינו תקין', 'נא נסה שוב'],
  // "קו 999 אינו עובר בתחנה מחלף חמד. נא נסה שוב"
  lineNotAtStation: (line, stopName) => [`קו ${line} אינו עובר בתחנה ${stopName}`, 'נא נסה שוב'],
  // Played before the line number: "<lineConfirmPrefix> 480 <confirmOptions>"
  lineConfirmPrefix: ['מספר הקו שהוקש הוא'],
  enterTime: [
    'נא הקש את שעת היציאה המתוכננת של האוטובוס מתחנת המוצא',
    'שעות ודקות בארבע ספרות ולאחריו הקש סולמית',
  ],
  reenterTime: ['הקש שוב את שעת היציאה', 'שעות ודקות בארבע ספרות ולאחריו הקש סולמית'],
  invalidTime: ['השעה שהוקשה אינה תקינה', 'נא נסה שוב'],
  timeInFuture: ['השעה שהוקשה עדיין לא הגיעה', 'נא נסה שוב'],
  // No schedule for the incident date and no same-weekday substitute: played, then hang up
  scheduleUnavailable: ['מצטערים', 'אין מידע כרגע על התאריך שהוזן'],
  // "אין נסיעה לקו 480 מכיוון <origin> לכיוון <destination> בשעה 14:05. נא נסה שוב"
  // ends: { from, to } of the line at the station, or null when it has several directions there
  noTripAtTime: (line, ends, time) => [
    ends
      ? `אין נסיעה לקו ${line} מכיוון ${ends.from} לכיוון ${ends.to} בשעה ${time}`
      : `אין נסיעה לקו ${line} בשעה ${time}`,
    'נא נסה שוב',
  ],
  // Several directions left at that time: "לנסיעה לכיוון <destination> הקש אחת" ...
  chooseDirection: (destinations) =>
    destinations.map((to, i) => `לנסיעה לכיוון ${to} הקש ${DIGIT_WORDS[i + 1]}`),
  // Played before the time: "<timeConfirmPrefix> 14:05 לכיוון <destination> <confirmOptions>"
  timeConfirmPrefix: ['שעת היציאה שהוקשה היא'],
  towards: (destination) => `לכיוון ${destination}`,
  // Followed by the list of active reasons: "<description> הקש" + the code digit by digit
  enterReason: ['נא הקש מספר סיבת התלונה ובסיום הקש סולמית'],
  reenterReason: ['הקש שוב מספר סיבת התלונה ובסיום הקש סולמית'],
  invalidReason: ['מספר הסיבה שהוקש אינו תקין', 'נא נסה שוב'],
  reasonOption: (description) => `${description} הקש`,
  // Played before the description: "<reasonConfirmPrefix> <description> <confirmOptions>"
  reasonConfirmPrefix: ['סיבת התלונה שהוקשה היא'],
  // Late departure only: when the bus actually reached the caller's station
  enterArrival: [
    'נא הקש את שעת הגעת האוטובוס לתחנה',
    'שעות ודקות בארבע ספרות ולאחריו הקש סולמית',
  ],
  reenterArrival: ['הקש שוב את שעת ההגעה', 'שעות ודקות בארבע ספרות ולאחריו הקש סולמית'],
  invalidArrival: ['השעה שהוקשה אינה תקינה', 'נא נסה שוב'],
  arrivalInFuture: ['השעה שהוקשה עדיין לא הגיעה', 'נא נסה שוב'],
  // Played before the time: "<arrivalConfirmPrefix> 14:20 <confirmOptions>"
  arrivalConfirmPrefix: ['שעת ההגעה שהוקשה היא'],
  detailsReceived: ['תודה', 'הפרטים התקבלו'],
  // The complaint could not be stored (database error)
  saveFailed: ['אירעה שגיאה ולא הצלחנו לשמור את התלונה', 'נא נסה שוב מאוחר יותר'],
  // First request of a call from a hidden or unrecognized number: no complaint can be stored
  phoneNotIdentified: ['לא ניתן להגיש תלונה ממספר חסוי או לא מזוהה', 'נא התקשר ממספר מזוהה'],
  tooManyAttempts: ['מספר הניסיונות הסתיים', 'תודה שפנית אלינו ולהתראות'],
  error: ['אירעה שגיאה במערכת', 'נא נסה שוב מאוחר יותר'],
});
