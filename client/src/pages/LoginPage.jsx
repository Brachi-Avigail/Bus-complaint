import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { BusIcon } from '../components/Icons.jsx';

const errorMessage = (err) => {
  if (err?.status === 401) return 'שם המשתמש או הסיסמה שגויים';
  if (err?.status === 429) return 'יותר מדי ניסיונות התחברות. נסה שוב בעוד כמה דקות';
  if (err?.status === 0) return 'אין חיבור לשרת. בדוק את החיבור ונסה שוב';
  return 'ההתחברות נכשלה. נסה שוב';
};

export default function LoginPage() {
  const { status, notice, login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (status === 'in') return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('יש למלא שם משתמש וסיסמה');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await login(username, password);
    } catch (err) {
      setError(errorMessage(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <form className="card login-card" onSubmit={submit} noValidate>
        <div className="login-brand">
          <span className="logo" aria-hidden="true">
            <BusIcon />
          </span>
          <h1>תלונות נוסעים</h1>
          <p>כניסת מנהלים</p>
        </div>

        {notice && !error && (
          <p className="alert alert-info" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        <div className="field">
          <label htmlFor="login-username">שם משתמש</label>
          <input
            id="login-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </div>
        <div className="field">
          <label htmlFor="login-password">סיסמה</label>
          <input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </div>
        <button type="submit" className="btn primary block" disabled={busy || status === 'checking'}>
          {busy ? 'מתחבר…' : 'התחבר'}
        </button>
      </form>
    </main>
  );
}
