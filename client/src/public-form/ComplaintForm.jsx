import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFormSettings, fetchStopLines, fetchTrips, sendComplaint } from '../api/publicComplaints.js';
import { formatDate, formatTime } from '../utils/format.js';
import { Captcha } from './Captcha.jsx';
import { describe, Field, FieldNotes } from './Field.jsx';
import {
  change, chooseStop, chooseTrip, dateLimits, emptyForm, FIELDS, LATE_REASON, setLines, setServerErrors, setTrips,
  toPayload, tripQuery, typeStop, validate,
} from './formState.js';
import { fieldMessage, formMessage, LABELS } from './messages.js';
import { StopField } from './StopField.jsx';

const TRIPS_PAUSE_MS = 400;
// Answers that come before the captcha is checked: the token can be used again
const TOKEN_KEPT = new Set(['INVALID_FIELDS', 'RATE_LIMITED', 'BAD_REQUEST']);

const Page = ({ children }) => (
  <>
    <header className="top">
      <div>
        <h1>תלונה על נסיעה באוטובוס</h1>
        <p>ממלאים את כל הפרטים ושולחים. כל השדות חובה.</p>
      </div>
    </header>
    <main className="page">{children}</main>
  </>
);

/** Loads the settings, then shows the form, the thank-you message, or why there is no form. */
export function ComplaintForm() {
  const [settings, setSettings] = useState(null);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null); // { complaintId, email }

  const load = useCallback(() => {
    setFailure(null);
    fetchFormSettings().then(setSettings, (err) => setFailure(err.code ?? 'LOAD'));
  }, []);
  useEffect(load, [load]);

  if (done) {
    return <Page><ThankYou {...done} emailReceipt={settings.emailReceipt} onAgain={() => setDone(null)} /></Page>;
  }
  if (failure) {
    return (
      <Page>
        <div className="box state" role="alert">
          <p>{failure === 'FORM_DISABLED' ? formMessage(failure) : 'לא ניתן לטעון את הטופס כרגע.'}</p>
          <button type="button" className="go" onClick={load}>ניסיון נוסף</button>
        </div>
      </Page>
    );
  }
  if (!settings) return <Page><p className="state" role="status">טוען…</p></Page>;
  return <Page><Form settings={settings} onDone={setDone} /></Page>;
}

function ThankYou({ complaintId, email, emailReceipt, onAgain }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.focus();
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className="box done">
      <h2 ref={ref} tabIndex={-1}>התלונה התקבלה</h2>
      <p>מספר התלונה</p>
      <strong>{complaintId}</strong>
      <p>כדאי לשמור את המספר.{emailReceipt && <> אישור יישלח גם אל <bdi>{email}</bdi></>}</p>
      <button type="button" className="go" onClick={onAgain}>הגשת תלונה נוספת</button>
    </div>
  );
}

function Form({ settings, onDone }) {
  const [state, setState] = useState(emptyForm);
  const [formError, setFormError] = useState(null); // { code, retryAfter }
  const [sending, setSending] = useState(false);
  const [finding, setFinding] = useState(false);
  const [token, setToken] = useState(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const [tripsRound, setTripsRound] = useState(0);
  const [attempt, setAttempt] = useState(0); // moves the focus to the error box after each send
  const sendingRef = useRef(false);
  const uncertainRef = useRef(false); // a send ended without an answer: it may have been stored
  const alertRef = useRef(null);
  const { values: v, errors, lines, trips, trip } = state;
  const { min, max } = dateLimits();

  const set = (field) => (e) => {
    const { value } = e.target;
    setState((s) => change(s, field, value));
  };
  const input = (field) => ({ name: field, value: v[field], error: errors[field], onChange: set(field) });

  // Lines of the chosen stop
  const stopCode = v.stop?.code;
  useEffect(() => {
    if (!stopCode) return undefined;
    const controller = new AbortController();
    fetchStopLines(stopCode, controller.signal)
      .then((data) => setState((s) => setLines(s, data)))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        const code = err.code === 'STOP_NOT_FOUND' ? 'STOP_NOT_FOUND' : null;
        if (code) setState((s) => ({ ...s, errors: { ...s.errors, stop: code } }));
        else setFormError({ code: err.code === 'RATE_LIMITED' ? err.code : 'LOOKUP', retryAfter: err.retryAfter });
      });
    return () => controller.abort();
  }, [stopCode]);

  // Trips, once date + stop + line + time are filled
  const query = tripQuery(state);
  const queryKey = query && JSON.stringify(query);
  useEffect(() => {
    if (!queryKey) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setFinding(true);
      fetchTrips(JSON.parse(queryKey), controller.signal)
        .then((data) => setState((s) => setTrips(s, data)))
        .catch((err) => {
          if (err.name === 'AbortError' || err.code !== 'INVALID_FIELDS') return; // sending checks it again
          const found = Object.fromEntries(err.details.map((e) => [e.field, e.code]));
          setState((s) => ({ ...s, trip: null, errors: { ...s.errors, ...found } }));
        })
        .finally(() => !controller.signal.aborted && setFinding(false));
    }, TRIPS_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
      setFinding(false);
    };
  }, [queryKey, tripsRound]);

  useEffect(() => {
    if (attempt) alertRef.current?.focus();
  }, [attempt]);

  const fail = (list, whole = null) => {
    setFormError(whole);
    if (list) setState((s) => setServerErrors(s, list));
    setAttempt((n) => n + 1);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (sendingRef.current) return;
    const local = validate(state);
    // An error the server already reported about these values (e.g. no such trip) still holds
    for (const field of ['date', 'stop', 'line', 'time']) if (errors[field] && !local[field]) local[field] = errors[field];
    if (Object.keys(local).length) return fail(Object.entries(local).map(([field, code]) => ({ field, code })));
    if (settings.captchaSiteKey && !token) return fail([], { code: 'CAPTCHA_MISSING' });

    sendingRef.current = true;
    setSending(true);
    setFormError(null);
    try {
      const { complaintId } = await sendComplaint(toPayload(state, token));
      onDone({ complaintId, email: v.email.trim() });
    } catch (err) {
      const code = err.code ?? (err.status ? 'SERVER_ERROR' : 'NETWORK');
      if (!TOKEN_KEPT.has(code)) setCaptchaRound((n) => n + 1);
      if (code === 'INVALID_FIELDS') {
        fail(err.details);
        if (err.details.some((d) => d.field === 'direction')) setTripsRound((n) => n + 1);
      } else {
        const known = code === 'DUPLICATE' && uncertainRef.current ? 'DUPLICATE_AFTER_FAILURE' : code;
        fail([], { code: known, retryAfter: err.retryAfter });
      }
      uncertainRef.current = code === 'NETWORK' || err.status >= 500;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const wrong = FIELDS.filter((f) => errors[f]);
  const goTo = (field) => (e) => {
    e.preventDefault();
    const el = document.getElementById(field) ?? document.querySelector(`[name="${field}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'center' });
  };
  const showAlert = attempt > 0 && wrong.length > 0;
  const late = Number(v.reason) === LATE_REASON;

  return (
    <form noValidate onSubmit={submit}>
      {(showAlert || formError) && (
        <div className="alert" role="alert" tabIndex={-1} ref={alertRef}>
          {formError && <p><b>{formMessage(formError.code, formError.retryAfter)}</b></p>}
          {showAlert && (
            <>
              <h2>{wrong.length === 1 ? 'פרט אחד דורש תיקון' : `${wrong.length} פרטים דורשים תיקון`}</h2>
              <p>התלונה עדיין לא נשלחה. שאר הפרטים נשמרו.</p>
              <ul>
                {wrong.map((f) => (
                  <li key={f}><a href={`#${f}`} onClick={goTo(f)}>{LABELS[f]}: {fieldMessage(errors[f])}</a></li>
                ))}
              </ul>
            </>
          )}
          {settings.ivrPhone && formError && <p>אפשר להגיש תלונה גם בטלפון: <bdi>{settings.ivrPhone}</bdi></p>}
        </div>
      )}

      <div className="cols">
        <div>
          <section className="box">
            <h2>הנסיעה</h2>
            <div className="fields">
              <Field {...input('date')} type="date" min={min} max={max} hint="עד 30 יום אחורה. התאריך שבו האוטובוס יצא מתחנת המוצא" />
              <StopField
                text={v.stopText}
                chosen={v.stop}
                error={errors.stop}
                onType={(text) => setState((s) => typeStop(s, text))}
                onChoose={(stop) => {
                  setFormError(null);
                  setState((s) => chooseStop(s, stop));
                }}
              />
              <Field {...input('line')} size="s2">
                {(attrs) => (
                  <select {...attrs} disabled={!lines}>
                    <option value="">{lines ? 'בחירת קו' : v.stop && !errors.stop ? 'טוען קווים…' : 'קודם בוחרים תחנה'}</option>
                    {(lines ?? []).map((l) => <option key={l}>{l}</option>)}
                  </select>
                )}
              </Field>
              <Field {...input('time')} size="s2" type="time" hint="לפי לוח הזמנים" />
              <Field
                name="direction"
                error={errors.direction}
                size="s2"
                value={trips && trip ? trips.indexOf(trip) : ''}
                onChange={(e) => {
                  const chosen = trips[e.target.value] ?? null;
                  setState((s) => chooseTrip(s, chosen));
                }}
              >
                {(attrs) => (
                  <select {...attrs} disabled={!trips}>
                    <option value="">{trips ? 'בחירת כיוון' : finding ? 'מחפש נסיעה…' : 'אחרי קו ושעה'}</option>
                    {(trips ?? []).map((t, i) => (
                      <option key={`${t.directionId}`} value={i}>
                        {`${t.destination ? `לכיוון ${t.destination}` : 'כיוון לא ידוע'}, יציאה ${formatTime(t.plannedDepartureAt)}`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {state.substitutedFrom && (
                <p className="note s6" role="status">
                  לוח הזמנים של התאריך שנבחר אינו זמין. הנסיעה נבדקה לפי אותו יום בשבוע, {formatDate(state.substitutedFrom)}.
                </p>
              )}
            </div>
          </section>

          <section className="box">
            <h2>התקלה</h2>
            <div className="fields">
              <fieldset className={`f s6${errors.reason ? ' bad' : ''}`} {...describe('reason', errors.reason)}>
                <legend>{LABELS.reason}</legend>
                <div className="radios">
                  {settings.reasons.map((r) => (
                    <label key={r.code}>
                      <input type="radio" name="reason" value={r.code} checked={v.reason === String(r.code)} onChange={set('reason')} />
                      {r.description}
                    </label>
                  ))}
                </div>
                <FieldNotes name="reason" error={errors.reason} />
              </fieldset>
              {late && <Field {...input('arrival')} type="time" />}
            </div>
          </section>

          <section className="box">
            <h2>הפרטים שלך</h2>
            <div className="fields">
              <Field {...input('tz')} size="s2" inputMode="numeric" maxLength={9} dir="ltr" autoComplete="off" />
              <Field {...input('firstName')} size="s2 keep" autoComplete="given-name" maxLength={100} />
              <Field {...input('lastName')} size="s2 keep" autoComplete="family-name" maxLength={100} />
              <Field {...input('phone')} type="tel" dir="ltr" autoComplete="tel" maxLength={20} />
              <Field
                {...input('email')}
                type="email"
                dir="ltr"
                autoComplete="email"
                maxLength={254}
                hint={settings.emailReceipt ? 'לכאן יישלח אישור על קבלת התלונה' : undefined}
              />
            </div>
            {/* Honeypot: people do not see it, simple bots fill it */}
            <div className="trap" aria-hidden="true">
              <label htmlFor="website">אתר</label>
              <input id="website" name="website" tabIndex={-1} autoComplete="off" value={v.website} onChange={set('website')} />
            </div>
          </section>
        </div>

        <aside className="box">
          <h2>סיכום התלונה</h2>
          <Summary state={state} reasons={settings.reasons} late={late} />
          <div className="send">
            {settings.captchaSiteKey && <Captcha siteKey={settings.captchaSiteKey} round={captchaRound} onToken={setToken} />}
            <button type="submit" className="go" disabled={sending}>{sending ? 'שולח…' : 'שליחת התלונה'}</button>
          </div>
          <p className="hint">הפרטים משמשים לטיפול בתלונה בלבד.</p>
        </aside>
      </div>
    </form>
  );
}

function Summary({ state: { values: v, errors, trips, trip }, reasons, late }) {
  const rows = [
    ['date', 'תאריך', v.date && formatDate(v.date)],
    ['stop', 'תחנה', v.stop && v.stopText],
    ['line', 'קו', v.line],
    ['time', 'יציאה מהמוצא', trips && trip ? formatTime(trip.plannedDepartureAt) : v.time],
    ['direction', 'כיוון', trips && trip?.destination],
    ['reason', 'סיבה', reasons.find((r) => String(r.code) === v.reason)?.description],
    ...(late ? [['arrival', 'הגעה בפועל', v.arrival]] : []),
  ];
  return (
    <dl>
      {rows.map(([field, label, value]) => (
        <div key={field} className={errors[field] ? 'b' : undefined}>
          <dt>{label}</dt>
          <dd>{errors[field] ? 'דורש תיקון' : value || '–'}</dd>
        </div>
      ))}
    </dl>
  );
}
