import { useEffect, useState } from 'react';
import { searchStops } from '../api/publicComplaints.js';
import { Field } from './Field.jsx';

const PAUSE_MS = 300;

/** Stop by number or name, with a list of matches (ARIA combobox: arrows, Enter, Esc). */
export function StopField({ text, chosen, error, onType, onChoose }) {
  const [matches, setMatches] = useState(null); // null = no list
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const query = text.trim();
  const searching = focused && !chosen && query.length >= 2;

  useEffect(() => {
    setMatches(null);
    setActive(-1);
    if (!searching) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchStops(query, controller.signal)
        .then(setMatches)
        .catch(() => {}); // the number can still be typed; sending checks it
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, searching]);

  const open = searching && matches !== null;
  const choose = (stop) => {
    setMatches(null);
    onChoose(stop);
  };

  const onKeyDown = (e) => {
    if (!open || !matches.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i < 0 && step < 0 ? matches.length - 1 : (i + step + matches.length) % matches.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(matches[Math.max(active, 0)]);
    } else if (e.key === 'Escape') {
      setMatches(null);
    }
  };

  const onBlur = () => {
    setFocused(false);
    // A complete stop number needs no choice from the list
    if (!chosen && /^\d{1,5}$/.test(query) && Number(query) > 0) onChoose({ code: Number(query), name: '' });
  };

  return (
    <Field name="stop" error={error} hint="מספר התחנה (מופיע על השלט) או חלק מהשם">
      {(attrs) => (
        <div className="combo">
          <input
            {...attrs}
            value={text}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls="stop-list"
            aria-activedescendant={active >= 0 ? `stop-option-${active}` : undefined}
            autoComplete="off"
            maxLength={150}
            onChange={(e) => onType(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={onBlur}
            onKeyDown={onKeyDown}
          />
          <ul id="stop-list" role="listbox" aria-label="תחנות מתאימות" hidden={!open || !matches.length}>
            {(matches ?? []).map((s, i) => (
              <li
                key={s.code}
                id={`stop-option-${i}`}
                role="option"
                aria-selected={i === active}
                ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                // mousedown: before the blur of the input
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
              >
                <b>{s.code}</b> {s.name}
              </li>
            ))}
          </ul>
          <p className="hint" role="status">
            {open && (matches.length ? <span className="sr-only">{`נמצאו ${matches.length} תחנות`}</span> : 'לא נמצאה תחנה מתאימה')}
          </p>
        </div>
      )}
    </Field>
  );
}
