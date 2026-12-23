import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { AlertTriangle, KeyRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import Button from './ui/Button';
import EmptyState from './ui/EmptyState';
import Skeleton from './ui/Skeleton';

export function Splash() {
  return (
    <div className="hv-splash" role="status" aria-label="Loading">
      <div style={{ width: 220, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Skeleton height={28} />
        <Skeleton height={12} width="70%" />
        <Skeleton height={12} width="85%" />
      </div>
    </div>
  );
}

function SetupNeeded() {
  return (
    <div className="hv-splash">
      <EmptyState
        icon={KeyRound}
        title="Firebase isn't configured yet"
        text="Copy frontend/.env.example to frontend/.env and fill in your Firebase web app values, then restart the dev server."
      />
    </div>
  );
}

/** Signed-in users only. New users are sent through onboarding first. */
export function ProtectedRoute({ allowUnonboarded = false }) {
  const { firebaseConfigured, firebaseUser, profile, profileError, authReady, reloadProfile, logout } = useAuth();
  const location = useLocation();

  if (!firebaseConfigured && !firebaseUser) return <SetupNeeded />;
  if (!authReady) return <Splash />;
  if (!firebaseUser) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  if (profileError && !profile) {
    return (
      <div className="hv-splash">
        <EmptyState
          icon={AlertTriangle}
          title="We couldn't load your account"
          text={profileError.message}
          action={
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <Button variant="primary" onClick={() => reloadProfile().catch(() => {})}>Try again</Button>
              <Button onClick={logout}>Sign out</Button>
            </div>
          }
        />
      </div>
    );
  }
  if (!profile) return <Splash />;

  const onboarded = !!profile.user.onboarded;
  if (!onboarded && !allowUnonboarded) return <Navigate to="/onboarding" replace />;
  if (onboarded && allowUnonboarded) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

/** Login / register / forgot-password: bounce signed-in users to the app. */
export function GuestRoute() {
  const { firebaseConfigured, firebaseUser, authReady } = useAuth();
  if (!firebaseConfigured && !firebaseUser) return <SetupNeeded />;
  if (!authReady) return <Splash />;
  if (firebaseUser) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
