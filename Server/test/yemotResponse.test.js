import { test } from 'node:test';
import assert from 'node:assert/strict';

// Must be set before env.js is imported. dotenv never overrides existing vars.
Object.assign(process.env, {
  NODE_ENV: 'test',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'test-key',
  IVR_USE_RECORDINGS: 'false', // recordings are passed explicitly in the tests below
});
const {
  ttsParts,
  messageParts,
  digits,
  dynamic,
  phrase,
  recordingPart,
  readDigits,
  messageAndHangup,
  emptyResponse,
} = await import('../src/utils/yemotResponse.js');
const { ivrMessages } = await import('../src/config/ivrMessages.js');
const { ivrRecordings } = await import('../src/config/ivrRecordings.js');

test('ttsParts joins sentences with "." and strips separators', () => {
  assert.equal(ttsParts(['שלום', 'נא הקש']), 't-שלום.t-נא הקש');
  assert.equal(ttsParts('א.ב-ג=ד&ה'), 't-א ב ג ד ה');
  assert.equal(ttsParts(['', 'x']), 't-x');
});

test('readDigits builds the read command', () => {
  const cmd = readDigits({
    prompt: ['שלום', 'נא הקש'],
    varName: 'ID',
    maxDigits: 9,
    minDigits: 5,
    timeoutSec: 10,
  });
  assert.equal(cmd, 'read=t-שלום.t-נא הקש=ID,no,9,5,10,No,yes,no');
});

test('readDigits rejects unsafe variable names', () => {
  assert.throws(() => readDigits({ prompt: ['x'], varName: 'a=b' }));
});

test('digits() parts are played digit by digit', () => {
  assert.equal(messageParts(['הקשת', digits('039337423'), 'סוף']), 't-הקשת.d-039337423.t-סוף');
  assert.throws(() => digits('12a'));
});

test('readDigits with allowed digits', () => {
  const cmd = readDigits({
    prompt: ['אישור'],
    varName: 'CONFIRM',
    maxDigits: 1,
    minDigits: 1,
    blockZero: true,
    allowedDigits: ['1', '2'],
  });
  assert.equal(cmd, 'read=t-אישור=CONFIRM,no,1,1,7,No,yes,yes,,1.2');
});

test('messageAndHangup plays a message then hangs up', () => {
  assert.equal(messageAndHangup(['תודה']), 'id_list_message=t-תודה&go_to_folder=hangup');
});

test('emptyResponse is an empty string', () => {
  assert.equal(emptyResponse(), '');
});

// Recordings ("f-") -----------------------------------------------------------------------

const withRecordings = (recordings) => ({ recordings, useRecordings: true });

test('a recorded sentence is sent as f-, the others stay t- and d-', () => {
  const options = withRecordings({ 'נא נסה שוב': '006_try_again' });
  assert.equal(
    messageParts(['שגיאה', 'נא נסה שוב', digits('12')], options),
    't-שגיאה.f-/1/006_try_again.d-12'
  );
});

test('IVR_USE_RECORDINGS=false sends recorded sentences as t-', () => {
  const recordings = { 'נא נסה שוב': '006_try_again' };
  assert.equal(messageParts(['נא נסה שוב'], { recordings, useRecordings: false }), 't-נא נסה שוב');
  // Default options: the switch is read from the environment (false in this file)
  assert.equal(messageParts(['נא נסה שוב'], { recordings }), 't-נא נסה שוב');
});

test('invalid recording file names are rejected', () => {
  for (const name of ['a.wav', '1/a', 'a-b', 'a b', 'א', 'A1', '', undefined]) {
    assert.throws(() => recordingPart(name), /Invalid recording file name/);
  }
  assert.throws(() => messageParts(['x'], withRecordings({ x: 'x&go_to_folder=hangup' })));
  assert.equal(recordingPart('001_welcome'), 'f-/1/001_welcome');
});

test('dynamic values are never replaced by a recording', () => {
  const options = withRecordings({ תודה: '051_thank_you' });
  assert.equal(messageParts([dynamic('תודה'), 'תודה'], options), 't-תודה.f-/1/051_thank_you');
  // Names of built-in object properties are not recordings
  assert.equal(messageParts(['constructor'], options), 't-constructor');
});

test('phrase: one t- part without recordings, split around recorded pieces', () => {
  const sentence = phrase('קו', dynamic('480'), 'אינו עובר בתחנה', dynamic('א.ב'));
  assert.equal(messageParts([sentence]), 't-קו 480 אינו עובר בתחנה א ב');
  assert.equal(
    messageParts([sentence], withRecordings({ 'אינו עובר בתחנה': '028_not_at_station' })),
    't-קו 480.f-/1/028_not_at_station.t-א ב'
  );
});

test('mixed messages without recordings are the same text as before the split', () => {
  const ends = { from: 'חיפה', to: 'אילת' };
  assert.equal(
    messageParts(ivrMessages.noTripAtTime('480', ends, '14:05')),
    't-אין נסיעה לקו 480 מכיוון חיפה לכיוון אילת בשעה 14:05.t-נא נסה שוב'
  );
  assert.equal(
    messageParts(ivrMessages.noTripAtTime('480', null, '14:05')),
    't-אין נסיעה לקו 480 בשעה 14:05.t-נא נסה שוב'
  );
  assert.equal(
    messageParts(ivrMessages.chooseDirection(['חיפה', 'אילת'])),
    't-לנסיעה לכיוון חיפה הקש אחת.t-לנסיעה לכיוון אילת הקש שתיים'
  );
  assert.equal(messageParts([ivrMessages.towards('אילת')]), 't-לכיוון אילת');
  assert.equal(messageParts([ivrMessages.reasonOption('אי יציאה')]), 't-אי יציאה הקש');
});

test('every recording belongs to a fixed text of ivrMessages', () => {
  const ends = { from: 'x', to: 'x' };
  const messages = [
    ...Object.values(ivrMessages).filter(Array.isArray),
    Object.values(ivrMessages.summaryLabels),
    ivrMessages.summaryMenu(true),
    ivrMessages.lineNotAtStation('1', 'x'),
    ivrMessages.noTripAtTime('1', ends, 'x'),
    ivrMessages.chooseDirection(['x']),
    [ivrMessages.towards('x'), ivrMessages.reasonOption('x')],
  ];
  const fixed = new Set(messages.flat().flatMap((item) => item.pieces ?? [item]));
  for (const text of Object.keys(ivrRecordings)) {
    assert.ok(fixed.has(text), `not a fixed IVR text: ${text}`);
  }
});

test('the welcome recording is active, the sentence after it stays TTS', () => {
  assert.equal(
    messageParts([...ivrMessages.welcome, ...ivrMessages.enterId], { useRecordings: true }),
    'f-/1/001_welcome.t-נא הקש מספר תעודת זהות ולסיום הקש סולמית'
  );
});
