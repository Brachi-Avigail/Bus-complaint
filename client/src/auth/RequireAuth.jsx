import { Navigate } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';

// The dashboard only for a signed-in admin; everyone else goes to the login screen
export function RequireAuth({ children }) {
  const { status } = useAuth();
  if (status === 'checking') {
    return (
      <div className="page-center" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <span className="sr-only">טוען…</span>
      </div>
    );
  }
  if (status !== 'in') return <Navigate to="/login" replace />;
  return children;
}
