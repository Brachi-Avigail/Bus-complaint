// Recordings that replace the TTS of fixed IVR sentences.
// Key: the exact sentence (or fixed piece of a sentence) in ivrMessages.js.
// Value: the file name in the Yemot folder RECORDINGS_FOLDER, without ".wav".
//   Yemot renames every uploaded file to the next free number (000, 001, ...), so take the name from
//   the file list there. It is not the number in docs/ivr-recordings.csv, which is in the comment.
// A sentence used in several messages is listed once. A sentence that is not listed is read by TTS.
//
// Add a line only after the file was uploaded to Yemot: the server cannot see which files exist
// there, so a missing file does not fall back to TTS by itself.
// List of all recordings and their status: docs/ivr-recordings.csv
// Turn all recordings off: IVR_USE_RECORDINGS=false
export const ivrRecordings = Object.freeze({
  'שלום וברוכים הבאים למערכת תלונות אוטובוסים': '000', // 001_welcome
  'נא הקש מספר תעודת זהות ולסיום הקש סולמית': '001', // 004_enter_id
});

// Yemot folder that holds the recordings, as a full path. The extension that calls this server
// (type=api) is the main folder, so a file name alone would be searched there and not found.
export const RECORDINGS_FOLDER = '/1';
