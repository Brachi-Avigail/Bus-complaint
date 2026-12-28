import { useId, useState } from 'react';
import { FilterIcon } from './Icons.jsx';
import { activeFilterCount, ID_MAX_DIGITS } from '../utils/filters.js';

/**
 * Filter bar. Lists and dates apply at once; the ID and phone fields after a short pause.
 * "סנן" applies everything now; "נקה סינון" returns to the default (last 30 days by problem date).
 * On narrow screens the bar folds behind a "סינון" button.
 */
export function FilterBar({ value, options, onChange, onApply, onClear }) {
  const [open, setOpen] = useState(false);
  const uid = useId();
  const id = (name) => `${uid}-${name}`;
  const count = activeFilterCount(value);
  const field = (name) => ({
    id: id(name),
    value: value[name],
    onChange: (e) => onChange(name, e.target.value),
  });

  const submit = (e) => {
    e.preventDefault();
    onApply();
  };

  return (
    <section className={`card filters${open ? ' open' : ''}`} aria-label="סינון">
      <button
        type="button"
        className="btn filter-toggle"
        aria-expanded={open}
        aria-controls={id('body')}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="filter-toggle-label">
          <FilterIcon />
          סינון
        </span>
        {count > 0 && <span className="chip">{count} פעילים</span>}
      </button>

      <form id={id('body')} className="filters-body" onSubmit={submit} role="search">
        <div className="fgrid">
          <div className="field">
            <label htmlFor={id('line')}>קו</label>
            <input {...field('line')} list={id('lines')} placeholder="חיפוש קו…" autoComplete="off" />
            <datalist id={id('lines')}>
              {options.lines.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
          </div>

          <div className="field">
            <label htmlFor={id('operator')}>חברה מפעילה</label>
            <select {...field('operator')}>
              <option value="">הכול</option>
              {options.operators.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>

          <fieldset className="field range-field">
            <legend>שעת יציאה</legend>
            <div className="range">
              <input type="time" step="60" aria-label="שעת יציאה – משעה" {...field('departureTimeFrom')} />
              <span aria-hidden="true">עד</span>
              <input type="time" step="60" aria-label="שעת יציאה – עד שעה" {...field('departureTimeTo')} />
            </div>
          </fieldset>

          <div className="field">
            <label htmlFor={id('customerId')}>ת״ז</label>
            <input
              {...field('customerId')}
              onChange={(e) => onChange('customerId', e.target.value.replace(/\D/g, '').slice(0, ID_MAX_DIGITS))}
              inputMode="numeric"
              placeholder="מספר ת״ז (חלקי או מלא)"
              autoComplete="off"
            />
          </div>

          <div className="field">
            <label htmlFor={id('customerPhone')}>טלפון</label>
            <input
              {...field('customerPhone')}
              onChange={(e) => onChange('customerPhone', e.target.value.replace(/[^\d-]/g, '').slice(0, 12))}
              inputMode="tel"
              placeholder="מספר טלפון (חלקי או מלא)"
              autoComplete="off"
            />
          </div>

          <fieldset className="field range-field dates">
            <legend>תאריך בעיה</legend>
            <div className="range">
              <input type="date" aria-label="תאריך בעיה – מתאריך" {...field('problemDateFrom')} />
              <span aria-hidden="true">עד</span>
              <input type="date" aria-label="תאריך בעיה – עד תאריך" {...field('problemDateTo')} />
            </div>
          </fieldset>

          <fieldset className="field range-field dates">
            <legend>תאריך הגשה</legend>
            <div className="range">
              <input type="date" aria-label="תאריך הגשה – מתאריך" {...field('submittedFrom')} />
              <span aria-hidden="true">עד</span>
              <input type="date" aria-label="תאריך הגשה – עד תאריך" {...field('submittedTo')} />
            </div>
          </fieldset>

          <div className="field">
            <label htmlFor={id('reasonId')}>סיבת תלונה</label>
            <select {...field('reasonId')}>
              <option value="">הכול</option>
              {options.reasons.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.description}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor={id('channel')}>ערוץ</label>
            <select {...field('channel')}>
              <option value="">הכול</option>
              <option value="ivr">טלפון</option>
              <option value="web">אתר</option>
            </select>
          </div>

          <div className="filter-actions">
            <button type="submit" className="btn primary">
              <FilterIcon />
              סנן
            </button>
            <button type="button" className="btn" onClick={onClear}>
              נקה סינון
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
