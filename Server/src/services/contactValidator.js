// Contact details of the public web form. Pure functions, no dependencies: the form in
// client/src/public-form imports this file, so the browser and the server share the rules.

// Same rule as the DB constraint users_phone_check (db/complaints.sql): starts with 0, 9-10 digits
export const PHONE_PATTERN = /^0\d{8,9}$/;
export const NAME_MAX = 100; // users.first_name / last_name
export const EMAIL_MAX = 254;

const EMAIL_PATTERN = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/;

/** '050-123 4567' -> '0501234567'; null when it is not an Israeli phone number. */
export const normalizeContactPhone = (raw) => {
  const phone = String(raw ?? '').replace(/[\s-]/g, '');
  return PHONE_PATTERN.test(phone) ? phone : null;
};

/** Trimmed, inner spaces collapsed; null when empty, too long, or without any letter. */
export const normalizeName = (raw) => {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  return name.length <= NAME_MAX && /\p{L}/u.test(name) ? name : null;
};

/** Trimmed; null when it does not look like an address. Whether it exists is not checked. */
export const normalizeEmail = (raw) => {
  const email = String(raw ?? '').trim();
  return email.length <= EMAIL_MAX && EMAIL_PATTERN.test(email) ? email : null;
};
