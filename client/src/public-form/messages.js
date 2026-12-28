// Hebrew texts for the error codes of /api/public and of the checks in formState.js

export const LABELS = {
  date: 'תאריך הנסיעה',
  stop: 'התחנה שבה המתנת',
  line: 'קו',
  time: 'שעת יציאה מתחנת המוצא',
  direction: 'כיוון',
  reason: 'מה קרה?',
  arrival: 'מתי האוטובוס הגיע לתחנה?',
  tz: 'תעודת זהות',
  firstName: 'שם פרטי',
  lastName: 'שם משפחה',
  phone: 'טלפון',
  email: 'מייל',
};

const FIELD_MESSAGES = {
  REQUIRED: 'שדה חובה',
  DATE_INVALID: 'התאריך אינו תקין',
  DATE_OUT_OF_RANGE: 'אפשר לדווח על נסיעה מהיום ועד 30 יום אחורה',
  SCHEDULE_UNAVAILABLE: 'אין לוח זמנים לתאריך הזה. נא לבחור תאריך אחר',
  STOP_NOT_SELECTED: 'נא לבחור תחנה מהרשימה',
  STOP_INVALID: 'מספר התחנה אינו תקין',
  STOP_NOT_FOUND: 'התחנה לא נמצאה',
  LINE_NOT_AT_STOP: 'הקו אינו עוצר בתחנה הזו',
  TIME_INVALID: 'השעה אינה תקינה',
  TIME_IN_FUTURE: 'השעה עדיין לא הגיעה',
  NO_TRIP: 'לא נמצאה נסיעה של הקו שיצאה מתחנת המוצא בשעה הזו',
  DIRECTION_REQUIRED: 'נא לבחור כיוון',
  TRIP_CHANGED: 'פרטי הנסיעה השתנו. נא לבחור כיוון מחדש',
  REASON_INACTIVE: 'נא לבחור סיבה מהרשימה',
  ARRIVAL_INVALID: 'השעה אינה תקינה',
  ARRIVAL_IN_FUTURE: 'השעה עדיין לא הגיעה',
  INVALID_ID: 'מספר תעודת הזהות אינו תקין',
  NAME_INVALID: 'השם אינו תקין',
  PHONE_INVALID: 'מספר הטלפון אינו תקין',
  EMAIL_INVALID: 'כתובת המייל אינה תקינה',
};
export const fieldMessage = (code) => FIELD_MESSAGES[code] ?? 'הפרט אינו תקין';

const FORM_MESSAGES = {
  CAPTCHA_MISSING: 'נא להמתין לסיום בדיקת האבטחה ולשלוח שוב.',
  CAPTCHA_FAILED: 'בדיקת האבטחה לא הצליחה. נא לשלוח שוב.',
  CAPTCHA_UNAVAILABLE: 'בדיקת האבטחה אינה זמינה כרגע, ולכן אי אפשר לשלוח את התלונה. נא לנסות מאוחר יותר.',
  DUPLICATE: 'תלונה זו כבר הוגשה בעבר, ואין צורך לשלוח אותה שוב.',
  DUPLICATE_AFTER_FAILURE: 'התלונה כבר נקלטה, כנראה בשליחה הקודמת. אין צורך לשלוח אותה שוב.',
  FORM_DISABLED: 'הטופס אינו זמין כרגע.',
  LOOKUP: 'לא ניתן לטעון את רשימת הקווים. נא לבחור את התחנה שוב.',
  NETWORK: 'לא התקבלה תשובה מהשרת. אפשר לשלוח שוב: אותה תלונה לא תישמר פעמיים.',
};

/** Text for an error of the whole form. retryAfter: seconds, from a 429. */
export const formMessage = (code, retryAfter) => {
  if (code === 'RATE_LIMITED') {
    const minutes = Math.max(1, Math.ceil((retryAfter || 60) / 60));
    return `נשלחו יותר מדי בקשות. נא לנסות שוב בעוד ${minutes === 1 ? 'דקה' : `${minutes} דקות`}.`;
  }
  return FORM_MESSAGES[code] ?? 'אירעה תקלה והתלונה לא נשלחה. נא לנסות שוב בעוד כמה דקות.';
};
