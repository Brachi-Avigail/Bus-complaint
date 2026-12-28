import { fieldMessage, LABELS } from './messages.js';

/** Attributes that connect an input to its hint and error for screen readers. */
export const describe = (name, error, hint) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(' ') || undefined,
});

export function FieldNotes({ name, error, hint }) {
  return (
    <>
      {hint && <p className="hint" id={`${name}-hint`}>{hint}</p>}
      {error && <p className="msg" id={`${name}-error`}>{fieldMessage(error)}</p>}
    </>
  );
}

/** Label + input (or the select passed as children's render function) + hint + error. */
export function Field({ name, error, hint, size = '', children, ...input }) {
  const attrs = { id: name, name, required: true, ...describe(name, error, hint), ...input };
  return (
    <div className={`f ${size}${error ? ' bad' : ''}`}>
      <label htmlFor={name}>{LABELS[name]}</label>
      {children ? children(attrs) : <input {...attrs} />}
      <FieldNotes name={name} error={error} hint={hint} />
    </div>
  );
}
