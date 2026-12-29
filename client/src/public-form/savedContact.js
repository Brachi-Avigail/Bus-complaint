// Contact details kept in this browser, only when the visitor ticks the box. Never the ID.
// Storage can be blocked or full: the form then works as if nothing was saved.

const KEY = 'complaint-contact';
export const CONTACT_FIELDS = ['firstName', 'lastName', 'phone', 'email'];

/** { firstName, lastName, phone, email }, or null when nothing (readable) is saved. */
export const loadContact = (storage = globalThis.localStorage) => {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    const contact = Object.fromEntries(
      CONTACT_FIELDS.filter((f) => typeof saved?.[f] === 'string').map((f) => [f, saved[f]])
    );
    return Object.keys(contact).length ? contact : null;
  } catch {
    return null;
  }
};

export const saveContact = (values, storage = globalThis.localStorage) => {
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries(CONTACT_FIELDS.map((f) => [f, values[f].trim()]))));
  } catch {
    // not saved
  }
};

export const clearContact = (storage = globalThis.localStorage) => {
  try {
    storage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
};
