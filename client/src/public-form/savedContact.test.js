import { expect, test } from 'vitest';
import { clearContact, loadContact, saveContact } from './savedContact.js';

const fakeStorage = () => {
  const data = new Map();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
};
const VALUES = { tz: '123456782', firstName: ' דוד ', lastName: 'כהן', phone: '0501234567', email: 'a@b.co', line: '480' };

test('saves name, phone and email only: never the ID or the trip', () => {
  const s = fakeStorage();
  saveContact(VALUES, s);
  expect(loadContact(s)).toEqual({ firstName: 'דוד', lastName: 'כהן', phone: '0501234567', email: 'a@b.co' });
  expect([...s.data.values()].join()).not.toContain('123456782');
  clearContact(s);
  expect(loadContact(s)).toBeNull();
});

test('broken content or blocked storage -> as if nothing was saved', () => {
  const s = fakeStorage();
  for (const bad of ['{', 'null', '5', '{"phone":7}']) {
    s.setItem('complaint-contact', bad);
    expect(loadContact(s)).toBeNull();
  }
  const blocked = new Proxy({}, { get: () => { throw new Error('blocked'); } });
  expect(loadContact(blocked)).toBeNull();
  expect(() => { saveContact(VALUES, blocked); clearContact(blocked); }).not.toThrow();
});
