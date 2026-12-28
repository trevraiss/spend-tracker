// SPDX-License-Identifier: AGPL-3.0-only

import { safeReturnPath } from '@spend-tracker/auth';
import { useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuthState, useServices } from '../services';

export function SignInPage() {
  const { auth } = useServices();
  const state = useAuthState();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const returnPath = safeReturnPath((location.state as { returnPath?: unknown } | null)?.returnPath);

  if (state.status === 'signed-in') return <Navigate to={returnPath} replace />;

  const signIn = () => {
    setBusy(true);
    setFailed(false);
    auth.signIn(returnPath).catch(() => {
      setBusy(false);
      setFailed(true);
    });
  };

  return (
    <section className="card narrow">
      <h1>Spend Tracker</h1>
      <p>Sign in with your email, password and authenticator app.</p>
      <button type="button" className="primary" onClick={signIn} disabled={busy}>
        {busy ? 'Redirecting…' : 'Sign in'}
      </button>
      {failed && <p role="alert" className="error">Sign-in is unavailable right now. Please try again.</p>}
    </section>
  );
}
