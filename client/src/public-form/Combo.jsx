import { useState } from 'react';
import { Field } from './Field.jsx';

/**
 * Text field with a list of suggestions (ARIA combobox: arrows, Enter, Esc). Typing is always free.
 *   options      [{ key, label, value }], or null while there is nothing to suggest
 *   enterPicks   Enter without moving in the list picks the first suggestion
 *   emptyText    shown when the list was searched and nothing matched
 */
export function Combo({ name, text, options, onType, onPick, onFocus, onBlur, enterPicks, emptyText, countText, ...field }) {
  const [focused, setFocused] = useState(false);
  const [closed, setClosed] = useState(false); // by Esc or a choice, until the next key
  const [active, setActive] = useState(-1);
  const listId = `${name}-list`;
  const open = focused && !closed && options !== null;
  const shown = open ? options : [];

  const pick = (option) => {
    setClosed(true);
    setActive(-1);
    onPick(option.value);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' && closed) return setClosed(false);
    if (!shown.length) return undefined;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i < 0 && step < 0 ? shown.length - 1 : (i + step + shown.length) % shown.length));
    } else if (e.key === 'Enter' && (active >= 0 || enterPicks)) {
      e.preventDefault();
      pick(shown[Math.max(active, 0)] ?? shown[0]);
    } else if (e.key === 'Escape') {
      setClosed(true);
    }
    return undefined;
  };

  return (
    <Field name={name} {...field}>
      {(attrs) => (
        <div className="combo">
          <input
            {...attrs}
            value={text}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={shown.length > 0}
            aria-controls={listId}
            aria-activedescendant={shown[active] ? `${name}-option-${active}` : undefined}
            autoComplete="off"
            onChange={(e) => {
              setClosed(false);
              setActive(-1);
              onType(e.target.value);
            }}
            onFocus={() => {
              setFocused(true);
              setClosed(false);
              onFocus?.();
            }}
            onBlur={() => {
              setFocused(false);
              setActive(-1);
              onBlur?.();
            }}
            onKeyDown={onKeyDown}
          />
          <ul id={listId} role="listbox" aria-label="הצעות" hidden={!shown.length}>
            {shown.map((option, i) => (
              <li
                key={option.key}
                id={`${name}-option-${i}`}
                role="option"
                aria-selected={i === active}
                ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                // mousedown: before the blur of the input
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(option);
                }}
              >
                {option.label}
              </li>
            ))}
          </ul>
          <p className="hint" role="status">
            {open && (shown.length ? <span className="sr-only">{countText(shown.length)}</span> : emptyText)}
          </p>
        </div>
      )}
    </Field>
  );
}
