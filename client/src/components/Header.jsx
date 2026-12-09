import { BusIcon, LogoutIcon } from './Icons.jsx';

const LIVE_LABELS = {
  live: 'עדכון חי',
  polling: 'בדיקה כל 30 שניות',
  connecting: 'מתחבר…',
};

export function Header({ username, liveMode, onLogout }) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo" aria-hidden="true">
          <BusIcon />
        </span>
        <div className="brand-text">
          <h1>תלונות נוסעים</h1>
          {username && <span className="brand-sub">מחובר/ת: {username}</span>}
        </div>
        <span className={`live live-${liveMode}`} title="עדכון תלונות חדשות">
          {LIVE_LABELS[liveMode]}
        </span>
      </div>
      <button type="button" className="btn" onClick={onLogout}>
        <LogoutIcon />
        התנתק
      </button>
    </header>
  );
}
