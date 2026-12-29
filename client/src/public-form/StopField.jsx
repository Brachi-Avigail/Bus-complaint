import { useEffect, useState } from 'react';
import { searchStops } from '../api/publicComplaints.js';
import { Combo } from './Combo.jsx';

const PAUSE_MS = 300;

/** Stop by number or name, with a list of matches from the server. */
export function StopField({ text, chosen, error, onType, onChoose }) {
  const [matches, setMatches] = useState(null); // null = no list
  const [focused, setFocused] = useState(false);
  const query = text.trim();
  const searching = focused && !chosen && query.length >= 2;

  useEffect(() => {
    setMatches(null);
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

  return (
    <Combo
      name="stop"
      error={error}
      hint="מספר התחנה (מופיע על השלט) או חלק מהשם"
      maxLength={150}
      text={text}
      options={searching && matches ? matches.map((s) => ({ key: s.code, value: s, label: <><b>{s.code}</b> {s.name}</> })) : null}
      enterPicks
      emptyText="לא נמצאה תחנה מתאימה"
      countText={(n) => `נמצאו ${n} תחנות`}
      onType={onType}
      onPick={onChoose}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        // A complete stop number needs no choice from the list
        if (!chosen && /^\d{1,5}$/.test(query) && Number(query) > 0) onChoose({ code: Number(query), name: '' });
      }}
    />
  );
}
