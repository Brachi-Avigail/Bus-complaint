import { Combo } from './Combo.jsx';
import { normalizeLine } from './formState.js';

/** Line number, typed freely. The lines of the stop are suggestions, once they are loaded. */
export function LineField({ text, lines, error, onType, onPick, onLeave }) {
  const typed = normalizeLine(text);
  const matches = lines?.filter((l) => l.startsWith(typed)) ?? [];
  const nothingToAdd = !matches.length || (matches.length === 1 && matches[0] === typed);
  return (
    <Combo
      name="line"
      size="s2"
      error={error}
      maxLength={10}
      text={text}
      options={nothingToAdd ? null : matches.map((l) => ({ key: l, value: l, label: l }))}
      countText={(n) => `${n} קווים מתאימים בתחנה`}
      onType={onType}
      onPick={onPick}
      onBlur={onLeave}
    />
  );
}
